import { describe, expect, it, vi } from 'vitest';
import type { SlideItem, SlideModel } from '@filens/core/presentation-support';
import { readSlideAnimations } from '../src/parser/slide-animations';
import { parseOpenXml } from '../src/parser/ordered-xml';
import { SlideAnimationPlayer } from '../src/render/slide-animations';
import type { SlideSoundPlayer } from '../src/render/slide-sound';

const dummySounds = {
  playAnimation: vi.fn(),
  stopAnimations: vi.fn(),
  hasAnimation: () => false
} as unknown as SlideSoundPlayer;

describe('PPTX timed media commands and bookmark triggers', () => {
  it('parses p:cmd media actions (playFrom, pause, stop) and onMediaBookmark triggers', () => {
    const slideXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:timing>
    <p:tnLst>
      <p:par>
        <p:cTn id="1" dur="indefinite" nodeType="tmRoot">
          <p:childTnLst>
            <p:seq concurrent="1" nextAc="seek">
              <p:cTn id="2" dur="indefinite" nodeType="mainSeq">
                <p:childTnLst>
                  <p:par>
                    <p:cTn id="3" fill="hold">
                      <p:stCondLst><p:cond delay="0"/></p:stCondLst>
                      <p:childTnLst>
                        <p:cmd type="call" cmd="playFrom(1.5)">
                          <p:cBhvr>
                            <p:cTn id="4" dur="2000" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>
                            <p:tgtEl><p:spTgt spid="10"/></p:tgtEl>
                          </p:cBhvr>
                        </p:cmd>
                      </p:childTnLst>
                    </p:cTn>
                  </p:par>
                  <p:par>
                    <p:cTn id="5" fill="hold">
                      <p:stCondLst><p:cond delay="0"/></p:stCondLst>
                      <p:childTnLst>
                        <p:cmd type="call" cmd="stop">
                          <p:cBhvr>
                            <p:cTn id="6" dur="1"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>
                            <p:tgtEl><p:spTgt spid="10"/></p:tgtEl>
                          </p:cBhvr>
                        </p:cmd>
                      </p:childTnLst>
                    </p:cTn>
                  </p:par>
                </p:childTnLst>
              </p:cTn>
            </p:seq>
            <p:seq concurrent="1" nextAc="seek">
              <p:cTn id="7" restart="whenNotActive" fill="hold" nodeType="interactiveSeq">
                <p:stCondLst>
                  <p:cond evt="onMediaBookmark" delay="0">
                    <p:tgtEl>
                      <p:spTgt spid="10"/>
                      <p:bmkTgt name="intro"/>
                    </p:tgtEl>
                  </p:cond>
                </p:stCondLst>
                <p:childTnLst>
                  <p:par>
                    <p:cTn id="8" fill="hold">
                      <p:stCondLst><p:cond delay="0"/></p:stCondLst>
                      <p:childTnLst>
                        <p:cmd type="call" cmd="pause">
                          <p:cBhvr>
                            <p:cTn id="9" dur="1"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>
                            <p:tgtEl><p:spTgt spid="10"/></p:tgtEl>
                          </p:cBhvr>
                        </p:cmd>
                      </p:childTnLst>
                    </p:cTn>
                  </p:par>
                </p:childTnLst>
              </p:cTn>
            </p:seq>
          </p:childTnLst>
        </p:cTn>
      </p:par>
    </p:tnLst>
  </p:timing>
</p:sld>`;

    const videoItem: SlideItem = {
      id: 'media-1',
      name: 'Demo Video',
      kind: 'media',
      mediaType: 'video',
      mediaId: 'ppt/media/video1.mp4',
      sourceDrawing: { id: '10', name: 'Demo Video' },
      transform: { x: 0, y: 0, width: 320, height: 180, rotation: 0, flipH: false, flipV: false },
      fill: { type: 'none' },
      order: 1,
      groupPath: []
    };

    const steps = readSlideAnimations(parseOpenXml(slideXml), [videoItem], { width: 960, height: 540 });
    expect(steps).toHaveLength(3);
    expect(steps[0].mediaActions).toEqual([
      { itemIndex: 0, action: 'play', delayMs: 0, fromTimeMs: 1500, endTimeMs: 3500 }
    ]);
    expect(steps[1].mediaActions).toEqual([
      { itemIndex: 0, action: 'stop', delayMs: 0 }
    ]);
    expect(steps[2].trigger).toMatchObject({
      targetId: '10',
      event: 'onMediaBookmark',
      bookmarkName: 'intro'
    });
    expect(steps[2].mediaActions).toEqual([
      { itemIndex: 0, action: 'pause', delayMs: 0 }
    ]);

    vi.useFakeTimers();
    try {
      const slideEl = document.createElement('div');
      slideEl.className = 'pptxv-slide';
      const itemEl = document.createElement('div');
      itemEl.className = 'pptxv-item';
      const video = document.createElement('video');
      const playSpy = vi.spyOn(video, 'play').mockResolvedValue(undefined);
      const pauseSpy = vi.spyOn(video, 'pause').mockImplementation(() => {});
      itemEl.appendChild(video);
      slideEl.appendChild(itemEl);

      const model: SlideModel = {
        id: 'slide-1',
        index: 0,
        title: 'Media Slide',
        background: { type: 'none' },
        width: 960,
        height: 540,
        items: [videoItem],
        animations: steps,
        warnings: []
      };

      const player = new SlideAnimationPlayer(
        document,
        () => slideEl,
        (k) => k,
        () => {},
        () => {},
        dummySounds
      );
      player.select(model);
      player.prepareSlideShow();

      expect(player.playSlideShowStep(true)).toBe(true);
      expect(video.currentTime).toBe(1.5);
      expect(playSpy).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(2000);
      expect(pauseSpy).toHaveBeenCalledTimes(1);

      expect(player.playSlideShowStep(true)).toBe(true);
      expect(pauseSpy).toHaveBeenCalledTimes(2);
      expect(video.currentTime).toBe(0);

      expect(player.triggerMediaBookmark(0, 'intro')).toBe(true);
      expect(pauseSpy).toHaveBeenCalledTimes(3);
      expect(player.triggerMediaBookmark(0, 'other')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
