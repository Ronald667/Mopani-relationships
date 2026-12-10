/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-afac4cd2'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "pwa-maskable-512x512.png",
    "revision": "83888d7419a084b612dbd9347b77ff78"
  }, {
    "url": "pwa-512x512.png",
    "revision": "41e8fd7dd51cd85aebd3e9a3fa820d38"
  }, {
    "url": "pwa-192x192.png",
    "revision": "a0bafbf2977eb91b71ada3a04550008a"
  }, {
    "url": "index.html",
    "revision": "bbeaa232001ab946a394cff538156683"
  }, {
    "url": "favicon.svg",
    "revision": "49091989d514b4f0e0755e73cf2fb199"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "c372b3d2dd29ac114f231ba2f8ece2e1"
  }, {
    "url": "assets/workbox-window.prod.es5-Bd17z0YL.js",
    "revision": null
  }, {
    "url": "assets/index-Cn07-anL.js",
    "revision": null
  }, {
    "url": "assets/index-BJBaTgiX.css",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261210-183224_0183b63b.png",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261210-180522_a785296b.png",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261202-215132_ce854f64.png",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261202-214524_be125075.png",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261202-213940_241741be.png",
    "revision": null
  }, {
    "url": "assets/aistudio/Screenshot_20261202-213005_56f09617.png",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "c372b3d2dd29ac114f231ba2f8ece2e1"
  }, {
    "url": "favicon.svg",
    "revision": "49091989d514b4f0e0755e73cf2fb199"
  }, {
    "url": "pwa-192x192.png",
    "revision": "a0bafbf2977eb91b71ada3a04550008a"
  }, {
    "url": "pwa-512x512.png",
    "revision": "41e8fd7dd51cd85aebd3e9a3fa820d38"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "83888d7419a084b612dbd9347b77ff78"
  }, {
    "url": "manifest.webmanifest",
    "revision": "d213a5254aeea7706da69309f5f6877b"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("index.html"), {
    denylist: [/^\/api\//]
  }));
  workbox.registerRoute(/^https:\/\/fonts\.googleapis\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "google-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.gstatic\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "gstatic-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');

}));
