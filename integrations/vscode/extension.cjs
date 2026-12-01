const vscode = require('vscode');
const { posix } = require('node:path');
const { contributes } = require('./package.json');

function escapeAttribute(value) {
  return value.replace(/[&"<>]/g, character => ({
    '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;'
  })[character]);
}

function activate(context) {
  const runtime = vscode.Uri.joinPath(context.extensionUri, 'dist', 'runtime');
  const provider = {
    openCustomDocument(uri) {
      return { uri, dispose() {} };
    },
    resolveCustomEditor(document, panel) {
      const { webview } = panel;
      webview.options = { enableScripts: true, localResourceRoots: [runtime] };
      const host = webview.cspSource;
      // The iWork protobuf decoder generates its legacy fallback at runtime.
      const script = escapeAttribute(webview.asWebviewUri(vscode.Uri.joinPath(runtime, 'preview.mjs')).toString());
      const styles = escapeAttribute(webview.asWebviewUri(vscode.Uri.joinPath(runtime, 'preview.css')).toString());
      const name = escapeAttribute(posix.basename(document.uri.path));
      const locale = escapeAttribute(vscode.env.language);
      const subscription = webview.onDidReceiveMessage(async message => {
        if (message === 'toggleFullscreen' && panel.active) {
          await vscode.commands.executeCommand('workbench.action.toggleFullScreen');
          return;
        }
        if (message?.type !== 'open' || !Number.isSafeInteger(message.requestId)) return;
        const { requestId } = message;
        try {
          const bytes = await vscode.workspace.fs.readFile(document.uri);
          await webview.postMessage({ requestId, bytes: Uint8Array.from(bytes).buffer });
        } catch (error) {
          await webview.postMessage({ requestId, error: error.message });
        }
      });
      panel.onDidDispose(() => subscription.dispose());
      webview.html = `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${host} 'unsafe-eval'; style-src ${host} 'unsafe-inline'; connect-src ${host} blob: data:; img-src ${host} blob: data:; font-src ${host} blob: data:; media-src ${host} blob: data:; worker-src blob: data:; frame-src blob: data: about:;">
<link rel="stylesheet" href="${styles}">
<title>FiLens Preview</title>
</head>
<body data-name="${name}">
<div id="state"><article><h1 id="name">${name}</h1><p id="status" role="status">${locale.startsWith('zh') ? '正在打开文件…' : 'Opening file…'}</p><button id="retry" type="button" hidden>${locale.startsWith('zh') ? '重试' : 'Retry'}</button></article></div>
<div id="preview" hidden></div>
<script type="module" src="${script}"></script>
</body>
</html>`;
    }
  };
  for (const { viewType } of contributes.customEditors) {
    context.subscriptions.push(vscode.window.registerCustomEditorProvider(viewType, provider, {
      supportsMultipleEditorsPerDocument: true,
      webviewOptions: { retainContextWhenHidden: true }
    }));
  }
  context.subscriptions.push(vscode.commands.registerCommand('filens.preview', async uri => {
    if (!uri) [uri] = await vscode.window.showOpenDialog({ canSelectMany: false }) ?? [];
    if (uri) await vscode.commands.executeCommand('vscode.openWith', uri, 'filens.document');
  }));
}

module.exports = { activate };
