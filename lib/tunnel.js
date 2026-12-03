'use strict';
// Online mode: a free Cloudflare "quick tunnel" gives this laptop a public
// https://xxxx.trycloudflare.com address, so guests can open the live page from
// any network (mobile data included). No Cloudflare account is needed.
// The address changes every time the server starts.

const fs = require('fs');

// cloudflared prints the real link in a box like "|  https://word-word-word.trycloudflare.com  |".
// Its error messages also mention https://api.trycloudflare.com, which must be ignored.
function isTunnelUrl(url) {
  return /^https:\/\/[a-z0-9]+(-[a-z0-9]+)+\.trycloudflare\.com$/.test(url) && !url.startsWith('https://api.');
}

async function startTunnel(port, onUrl, onStop = () => {}) {
  let cf;
  try {
    cf = require('cloudflared');
  } catch {
    console.log('  Online mode needs the cloudflared package. Run "npm install" first.');
    return null;
  }
  if (!fs.existsSync(cf.bin)) {
    console.log('  Downloading Cloudflare tunnel tool (first time only)...');
    await cf.install(cf.bin);
  }
  const t = cf.Tunnel.quick(`http://localhost:${port}`);
  let announced = false;
  let exited = false;
  t.on('url', (url) => {
    if (announced || !isTunnelUrl(url)) return;
    announced = true;
    onUrl(url);
  });
  t.on('error', (e) => console.log('  Tunnel error:', e.message));
  t.on('exit', () => {
    exited = true;
    if (announced) console.log("  Online link stopped. Guests on other networks can't connect until you restart.");
    else console.log('  Could not create the online link (no internet?). Wi-Fi only for now.');
    onStop();
  });
  // Give up waiting after a minute so the user is told something.
  setTimeout(() => {
    if (!announced && !exited) console.log('  Still waiting for the online link... check this laptop has internet access.');
  }, 60000).unref();
  return t;
}

module.exports = { startTunnel, isTunnelUrl };
