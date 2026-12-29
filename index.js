/**
 * Meziverse — entry point.
 *
 * SillyTavern loads this file as a module after the page has booted. All we do
 * here is wait until the extension slots exist, add the two ways in, and mount
 * the (hidden) root the scene lives in.
 */

import { whenReady } from './src/st.js';
import { mount, open, isOpen, applyMusic } from './src/overlay.js';
import { initBackgrounds } from './src/bgchain.js';
import { initMusic } from './src/music.js';
import { initMap, freshTagAtlas } from './src/map.js';
import { initMapAgent } from './src/mapagent.js';
import { initMapPrompt } from './src/mapinject.js';
import { initSceneReview } from './src/scenereview.js';
import { addLauncher, addDrawerBlock } from './src/launcher.js';

async function boot() {
    await whenReady();

    mount();
    // The chain rides the master switch: the scene's open state decides, and
    // until it is opened nothing runs.
    initBackgrounds({ isOpen });
    initMusic({ isOpen, onPickChange: applyMusic });
    initMap({ isOpen });
    initMapAgent({ isOpen });
    initMapPrompt({ isOpen, cachedTagAtlas: freshTagAtlas });
    initSceneReview({ isOpen });
    addLauncher(open);
    addDrawerBlock(open);

    console.info('[Meziverse] ready');
}

boot();
