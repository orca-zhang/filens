import { isArrayBufferLike, loadSourceBytes } from '../parser/load-source';
import { attachmentFilename, readOfficeAttachments } from '../parser/attachments';
import { openZipArchive, type ZipEntry } from '../parser/zip';
import { createPreviewContainerContext, descendPreviewContainer, PREVIEW_CONTAINER_LIMITS, waitForContainerTask } from './containers';
import { previewPasswordErrorCode } from './password';
import { isArchiveVolumeName, selectArchiveVolumes } from '../parser/archive-volumes';
import type { PreviewAttachment, PreviewAttachmentSource, PreviewEventMap, PreviewEventName, PreviewItemState, PreviewLoadContext, PreviewOptions, PreviewSession, PreviewSource, PreviewerInstance, SourceDescriptor } from './types';

/** Keep the document mounted while a child is open, preserving renderer state,
 * scroll position and virtual pages. Errors in a child stay inside its panel. */
export function createAttachmentPreviewSession(
  host: HTMLElement, options: PreviewOptions, format: string,
  createSession: (documentHost: HTMLElement) => PreviewSession
): PreviewSession {
  const doc = host.ownerDocument;
  const root = doc.createElement('div');
  root.className = 'filens-attachments-shell';
  const documentHost = doc.createElement('div');
  documentHost.className = 'filens-attachments-document';
  root.append(documentHost);
  host.replaceChildren(root);
  const inner = createSession(documentHost);
  const context = options.containerContext ?? createPreviewContainerContext();
  const t = options.translate ?? ((message: string) => message);
  const listeners = new Map<PreviewEventName, Set<(value: never) => void>>();
  const unsubscribes: Array<() => void> = [];
  const urls = new Set<string>();
  let controller: AbortController | undefined;
  let operation: { controller: AbortController; releases: Set<() => void>; resumeIndex?: () => void } | undefined;
  let child: PreviewerInstance | undefined;
  let childPanel: HTMLDivElement | undefined;
  let toolbar: HTMLDetailsElement | undefined;
  let childUnsubscribes: Array<() => void> = [];
  let parentName: string | undefined;
  let parentSensitive = false;
  let returnFocus: HTMLElement | undefined;
  let metadataWarnings: string[] = [];
  let availableAttachments: PreviewAttachment[] = [];
  let pauseIndex: (() => (() => void) | undefined) | undefined;

  const state = (): PreviewItemState => child
    ? { ...child.getState(), loading: false, error: null }
    : { ...inner.getState(), warnings: [...inner.getState().warnings, ...metadataWarnings] };
  const emit = <K extends PreviewEventName>(event: K, value: PreviewEventMap[K]) => {
    for (const callback of listeners.get(event) ?? []) callback(value as never);
  };
  for (const event of ['loading', 'rendered', 'statechange', 'error', 'warnings'] as const) {
    unsubscribes.push(inner.on(event, value => { if (!operation) emit(event, value); }));
  }
  const back = () => {
    const previous = operation, previousChild = child, panel = childPanel;
    operation = undefined;
    child = undefined;
    childPanel = undefined;
    previous?.controller.abort();
    try { childUnsubscribes.splice(0).forEach(unsubscribe => unsubscribe()); }
    finally {
      try { previousChild?.destroy(); }
      finally {
        previous?.releases.forEach(release => release());
        previous?.releases.clear();
      }
    }
    panel?.remove();
    if (operation) return;
    const inline = root.classList.contains('filens-attachments-shell--inline-child');
    root.classList.remove('filens-attachments-shell--inline-child');
    documentHost.hidden = false;
    documentHost.inert = false;
    if (toolbar) { toolbar.hidden = false; toolbar.inert = false; }
    const focus = returnFocus;
    returnFocus = undefined;
    if (inline && focus) {
      const parent = controller;
      // Visibility and inertness can settle after the click that closed the panel.
      doc.defaultView?.requestAnimationFrame(() => {
        if (controller !== parent || parent?.signal.aborted || operation || !doc.activeElement?.contains(documentHost)) return;
        const target = focus.isConnected ? focus : doc.getElementById(focus.id);
        if (target && documentHost.contains(target)) target.focus({ preventScroll: true });
      });
    } else if (focus?.isConnected) {
      focus.focus({ preventScroll: true });
    }
    previous?.resumeIndex?.();
    emit('statechange', state());
  };
  const button = (text: string, action: () => void): HTMLButtonElement => {
    const element = doc.createElement('button');
    element.type = 'button';
    element.textContent = text;
    element.addEventListener('click', action);
    return element;
  };
  const download = async (descriptor: SourceDescriptor, signal?: AbortSignal) => {
    const source = descriptor.source;
    const view = ArrayBuffer.isView(source) && source.buffer instanceof ArrayBuffer
      ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
      : source instanceof ArrayBuffer ? new Uint8Array(source) : undefined;
    const loaded = view ?? await loadSourceBytes(source, { signal, sensitive: descriptor.sensitive });
    const bytes = loaded.buffer instanceof ArrayBuffer
      ? new Uint8Array(loaded.buffer, loaded.byteOffset, loaded.byteLength) : new Uint8Array(loaded);
    let url: string;
    try {
      signal?.throwIfAborted();
      url = URL.createObjectURL(new Blob([bytes], { type: descriptor.contentType ?? 'application/octet-stream' }));
    } finally {
      if (descriptor.sensitive) {
        if (!view && !isArrayBufferLike(source)) loaded.fill(0);
        if (bytes.buffer !== loaded.buffer) bytes.fill(0);
      }
    }
    urls.add(url);
    const anchor = doc.createElement('a');
    anchor.href = url;
    anchor.download = descriptor.name ?? 'attachment.bin';
    anchor.click();
    // Allow the browser to consume the URL before releasing it.
    setTimeout(() => { if (urls.delete(url)) URL.revokeObjectURL(url); }, 1000);
  };
  const open = async (attachment: PreviewAttachment, downloadOnly = false, trigger?: HTMLElement,
    waitForList?: () => Promise<void>) => {
    const parent = controller;
    if (!parent || parent.signal.aborted) return;
    const sensitive = parentSensitive;
    const focus = returnFocus ?? trigger ?? (doc.activeElement instanceof HTMLElement ? doc.activeElement : undefined);
    back();
    if (controller !== parent || parent.signal.aborted || operation) return;
    returnFocus = focus;
    const current = new AbortController();
    const active = operation = { controller: current, releases: new Set<() => void>(), resumeIndex: pauseIndex?.() };
    const abort = () => { if (operation === active) back(); };
    const parentSignal = parent.signal;
    parentSignal.addEventListener('abort', abort, { once: true });
    current.signal.addEventListener('abort', () => parentSignal.removeEventListener('abort', abort), { once: true });
    const isCurrent = () => operation === active && !current.signal.aborted;
    if (trigger) {
      // Keep the slide laid out so the inline trigger stays mounted and in view.
      root.classList.add('filens-attachments-shell--inline-child');
      documentHost.inert = true;
      if (toolbar) toolbar.inert = true;
    } else {
      documentHost.hidden = true;
      if (toolbar) toolbar.hidden = true;
    }
    childPanel = doc.createElement('div');
    childPanel.className = 'filens-attachment-panel';
    const navigation = doc.createElement('div');
    navigation.className = 'filens-attachment-navigation';
    navigation.dataset.previewControls = '';
    const backButton = button(t('Back to document'), back);
    const label = doc.createElement('span');
    label.textContent = `${parentName ?? t('Document')} › ${attachment.name}`;
    navigation.append(backButton, label);
    const status = doc.createElement('p');
    status.className = 'filens-attachment-status';
    status.setAttribute('role', 'status');
    status.textContent = t('Loading preview...');
    const childHost = doc.createElement('div');
    childHost.className = 'filens-attachment-preview';
    childPanel.append(navigation, status, childHost);
    root.append(childPanel);
    const showError = (error: Error) => {
      if (!isCurrent()) return;
      if (previewPasswordErrorCode(error) === 'password_cancelled') { back(); return; }
      status.hidden = false;
      status.textContent = error.message;
      status.setAttribute('role', 'alert');
      // Failed children remain retryable without reopening the parent document.
    };
    let descriptor: PreviewAttachmentSource | undefined;
    const releaseRead = (value: PreviewAttachmentSource) => {
      const release = value.releaseSensitiveSource;
      if (!release) return;
      active.releases.delete(release);
      release();
    };
    const read = async (get: PreviewAttachment['read']): Promise<PreviewAttachmentSource> => {
      current.signal.throwIfAborted();
      const value = await waitForContainerTask(get(current.signal), current.signal, releaseRead);
      if (current.signal.aborted) {
        releaseRead(value);
        current.signal.throwIfAborted();
      }
      if (!value.releaseSensitiveSource) return value;
      active.releases.add(value.releaseSensitiveSource);
      return { ...value, sensitive: true };
    };
    const readDownload = async (): Promise<PreviewAttachmentSource> => {
      if (descriptor) return descriptor;
      try { return await read(signal => attachment.read(signal)); }
      catch (error) {
        current.signal.throwIfAborted();
        if (previewPasswordErrorCode(error) || !attachment.readRaw) throw error;
        return read(signal => attachment.readRaw!(signal));
      }
    };
    navigation.append(button(t('Download attachment'), () => {
      void readDownload().then(async value => {
        try { await download(value, current.signal); }
        finally { if (value !== descriptor && isCurrent()) releaseRead(value); }
      }).catch(showError);
    }));
    navigation.append(button(t('Retry'), () => { void open(attachment, false, trigger, waitForList); }));
    backButton.focus({ preventScroll: true });
    try {
      const childContext = downloadOnly ? context : descendPreviewContainer(context);
      descriptor = downloadOnly ? await readDownload() : await read(signal => attachment.read(signal));
      if (!isCurrent()) return;
      if (!downloadOnly && waitForList && descriptor.name && (isArchiveVolumeName(descriptor.name) || /\.(rar|zip)$/i.test(descriptor.name))) {
        // The complete list determines which sibling files form the archive.
        await waitForContainerTask(waitForList(), current.signal);
        if (!isCurrent()) return;
      }
      if (!downloadOnly && descriptor.name && (isArchiveVolumeName(descriptor.name) ||
          (/\.(rar|zip)$/i.test(descriptor.name) && availableAttachments.some(part => part !== attachment &&
            (isArchiveVolumeName(part.name) || /\.bin$/i.test(part.name)))))) {
        const named = [{ ...descriptor, name: descriptor.name }];
        for (const sibling of availableAttachments) {
          if (sibling === attachment || (!isArchiveVolumeName(sibling.name) && !/\.(rar|zip|bin)$/i.test(sibling.name))) continue;
          try {
            const value = await read(signal => sibling.read(signal));
            if (value.name) named.push({ ...value, name: value.name });
            else releaseRead(value);
          } catch (error) {
            current.signal.throwIfAborted();
            if (previewPasswordErrorCode(error) || (error instanceof Error && /limit/.test(error.message))) throw error;
            // Unrelated damaged OLE wrappers are not part of this volume set.
          }
        }
        const set = selectArchiveVolumes(descriptor.name, named);
        for (const part of named) {
          if (set ? !set.files.includes(part) : part !== named[0]) releaseRead(part);
        }
        if (set) descriptor = {
          ...set.primary,
          sensitive: set.files.some(part => part.sensitive),
          archiveVolumes: set.files.slice(1).map(part => ({ name: part.name, source: part.source }))
        };
      }
      label.textContent = `${parentName ?? t('Document')} › ${descriptor.name ?? attachment.name}`;
      if (downloadOnly) {
        await download(descriptor, current.signal);
        if (isCurrent()) back();
        return;
      }
      if (!options.previewerFactory) throw new Error(t('No previewer is configured for this attachment.'));
      child = options.previewerFactory(childHost, { ...options, containerContext: childContext });
      childUnsubscribes = [
        child.on('error', showError),
        child.on('statechange', () => {
          if (!isCurrent()) return;
          emit('statechange', state());
        }),
        child.on('warnings', warnings => { if (isCurrent()) emit('warnings', warnings); }),
        child.on('rendered', () => { if (isCurrent()) emit('rendered', state()); })
      ];
      const { releaseSensitiveSource: _, ...childSource } = descriptor;
      await waitForContainerTask(child.preview(sensitive ? { ...childSource, sensitive: true } : childSource), current.signal);
      if (!isCurrent()) return;
      if (child.getState().error) showError(new Error(child.getState().error!));
      else status.hidden = true;
      emit('statechange', state());
    } catch (error) {
      showError(error instanceof Error ? error : new Error(String(error)));
      if (isCurrent()) emit('statechange', state());
    }
  };

  function addAttachmentToolbar() {
    const details = toolbar = doc.createElement('details');
    details.className = 'filens-attachments';
    details.inert = documentHost.inert;
    details.dataset.previewControls = '';
    const summary = doc.createElement('summary');
    summary.textContent = t('Attachments');
    details.append(summary);
    root.prepend(details);
    return { details, summary };
  }

  function showAttachmentList(details: HTMLDetailsElement, summary: HTMLElement, attachments: PreviewAttachment[]) {
    summary.textContent = `${t('Attachments')} (${attachments.length})`;
    const list = doc.createElement('ul');
    for (const attachment of attachments) appendAttachment(list, attachment);
    details.append(list);
  }

  function appendAttachment(list: HTMLUListElement, attachment: PreviewAttachment, waitForList?: () => Promise<void>) {
    const row = doc.createElement('li');
    row.append(button(attachment.name, () => { void open(attachment, false, undefined, waitForList); }),
      button(t('Download attachment'), () => { void open(attachment, true); }));
    list.append(row);
  }

  function setMetadataWarning(failed: boolean) {
    if (failed === Boolean(metadataWarnings.length)) return;
    metadataWarnings = failed ? [t('Some document attachments could not be read.')] : [];
    emit('warnings', state().warnings);
    emit('statechange', state());
  }

  function bindLazyAttachmentToolbar(signal: AbortSignal) {
    const { details, summary } = addAttachmentToolbar();
    const status = doc.createElement('div');
    status.setAttribute('role', 'status');
    details.append(status);
    const list = doc.createElement('ul');
    const seen = new Set<string>();
    let inFlight: { controller: AbortController; promise: Promise<void> } | undefined;
    let loaded = false;
    const read = (fromAttachment = false): Promise<void> => {
      if (inFlight) return inFlight.promise;
      if ((!details.open && !fromAttachment) || signal.aborted || loaded) return Promise.resolve();
      const current = new AbortController();
      signal.addEventListener('abort', () => current.abort(), { once: true, signal: current.signal });
      status.textContent = t('Loading preview...');
      const append = (attachment: PreviewAttachment) => {
        if (current.signal.aborted || seen.has(attachment.id)) return;
        seen.add(attachment.id);
        availableAttachments.push(attachment);
        if (!list.parentNode) details.append(list);
        appendAttachment(list, attachment, () => read(true));
        summary.textContent = `${t('Attachments')} (${availableAttachments.length})`;
      };
      const promise = Promise.resolve().then(async () => {
        try {
          current.signal.throwIfAborted();
          const attachments = await waitForContainerTask(inner.getAttachments!(current.signal, append), current.signal);
          current.signal.throwIfAborted();
          for (const attachment of attachments) append(attachment);
          loaded = true;
          status.remove();
          if (!availableAttachments.length) details.remove();
          setMetadataWarning(false);
        } catch (error) {
          if (!current.signal.aborted) {
            const message = t('Some document attachments could not be read.');
            status.replaceChildren(message, button(t('Retry'), () => { void read().catch(() => {}); }));
            setMetadataWarning(true);
          }
          throw error;
        } finally {
          if (inFlight?.controller === current) inFlight = undefined;
          current.abort();
        }
      });
      inFlight = { controller: current, promise };
      return promise;
    };
    const stop = () => {
      const active = inFlight;
      inFlight = undefined;
      active?.controller.abort();
      return Boolean(active);
    };
    const resume = () => { void read().catch(() => {}); };
    // The attachment payload shares the listing's background range slots.
    pauseIndex = () => stop() ? resume : undefined;
    details.addEventListener('toggle', () => {
      if (details.open) resume();
      else stop();
    }, { signal });
  }

  const overrides: Partial<PreviewSession> = {
    refreshTranslations() { inner.refreshTranslations?.(); child?.refreshTranslations?.(); },
    refreshFontLayout() { if (child) child.refreshFonts?.(); else inner.refreshFontLayout?.(); },
    async load(source: PreviewSource, loadContext: PreviewLoadContext) {
      back();
      controller?.abort();
      toolbar?.remove();
      toolbar = undefined;
      pauseIndex = undefined;
      metadataWarnings = [];
      availableAttachments = [];
      const loadController = new AbortController();
      controller = loadController;
      const signal = loadController.signal;
      const parentSignal = loadContext.signal;
      const abort = () => loadController.abort();
      parentSignal?.addEventListener('abort', abort, { once: true });
      signal.addEventListener('abort', () => parentSignal?.removeEventListener('abort', abort), { once: true });
      if (parentSignal?.aborted) controller.abort();
      parentName = loadContext.descriptor.name;
      const sensitive = parentSensitive = Boolean(loadContext.descriptor.sensitive || loadContext.descriptor.password !== undefined);
      let officeZip: Promise<ReadonlyMap<string, ZipEntry>> | undefined = loadContext.zipEntries && Promise.resolve(loadContext.zipEntries);
      const officeIndex = () => {
        signal.throwIfAborted();
        if (!officeZip) {
          const pending = officeZip = openOfficeAttachmentIndex(source, signal, sensitive);
          void pending.catch(() => { if (officeZip === pending) officeZip = undefined; });
        }
        return officeZip;
      };
      const openAttachment: PreviewLoadContext['openAttachment'] = format === 'pptx' || format === 'pdf' ? (id, trigger) => {
        if (signal.aborted || !documentHost.contains(trigger)) return;
        if (typeof id !== 'string') {
          void open(id, false, trigger);
          return;
        }
        if (format !== 'pptx') return;
        const listed = availableAttachments.find(entry => entry.id === id);
        const resolveAttachment = async (readSignal?: AbortSignal) => {
          const activeSignal = readSignal ?? signal;
          activeSignal.throwIfAborted();
          const zip = await waitForContainerTask(officeIndex(), activeSignal);
          const [part] = await readOfficeAttachments(zip, context, signal, id, sensitive);
          if (!part) throw new Error(t('Some document attachments could not be read.'));
          return part;
        };
        void open(listed ?? {
          id, name: attachmentFilename(id),
          read: async readSignal => (await resolveAttachment(readSignal)).read(readSignal),
          readRaw: async readSignal => (await resolveAttachment(readSignal)).readRaw!(readSignal)
        }, false, trigger);
      } : undefined;
      await inner.load(source, { ...loadContext, signal, openAttachment });
      signal.throwIfAborted();
      if (inner.hasAttachments && inner.getAttachments && options.virtual !== false) {
        void waitForContainerTask(inner.hasAttachments(), signal).then(hasAttachments => {
          if (hasAttachments && !signal.aborted) bindLazyAttachmentToolbar(signal);
        }).catch(() => { if (!signal.aborted) setMetadataWarning(true); });
        return;
      }
      try {
        const attachments = await waitForContainerTask(inner.getAttachments ? inner.getAttachments()
          : ['docx', 'xlsx', 'pptx'].includes(format)
            ? readOfficeAttachments(await waitForContainerTask(officeIndex(), signal), context, signal, undefined, sensitive) : Promise.resolve([]), signal);
        signal.throwIfAborted();
        availableAttachments = attachments;
        if (!attachments.length) return;
        const { details, summary } = addAttachmentToolbar();
        showAttachmentList(details, summary, attachments);
      } catch (error) {
        if (signal.aborted) throw error;
        // A damaged embedded object must not prevent reading the document.
        setMetadataWarning(true);
      }
    },
    getState: state,
    on(event, callback) {
      let callbacks = listeners.get(event);
      if (!callbacks) listeners.set(event, callbacks = new Set());
      callbacks.add(callback as (value: never) => void);
      return () => callbacks.delete(callback as (value: never) => void);
    },
    destroy() {
      back();
      controller?.abort();
      availableAttachments = [];
      unsubscribes.splice(0).forEach(unsubscribe => unsubscribe());
      listeners.clear();
      inner.destroy();
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
      root.remove();
    }
  };
  return new Proxy(inner, {
    get(target, property) {
      if (property in overrides) return Reflect.get(overrides, property);
      const receiver = child && property in child ? child : target;
      const value = Reflect.get(receiver, property);
      return typeof value === 'function' ? value.bind(receiver) : value;
    }
  });
}

async function openOfficeAttachmentIndex(source: PreviewSource, signal: AbortSignal, sensitive: boolean): Promise<Map<string, ZipEntry>> {
  const bytes = await loadSourceBytes(source, { signal, sensitive });
  // A caller's ArrayBuffer is borrowed. Other source types returned an owned snapshot.
  const release = sensitive && !isArrayBufferLike(source) ? () => {
    bytes.fill(0);
    signal.removeEventListener('abort', release!);
  } : undefined;
  try {
    signal.throwIfAborted();
    if (release) signal.addEventListener('abort', release, { once: true });
    const zip = await openZipArchive(bytes, { signal, sensitive, maxEntryBytes: PREVIEW_CONTAINER_LIMITS.maxEntryBytes });
    signal.throwIfAborted();
    return zip;
  } catch (error) {
    release?.();
    throw error;
  }
}
