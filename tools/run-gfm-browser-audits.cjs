'use strict';
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
if (!process.argv[2]) throw new Error('Provide the path to the pinned GFM spec.txt');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'markdown-vision-gfm-visual-'));
try {
  for (const audit of ['gfm-reader-audit.cjs', 'gfm-visual-roundtrip.cjs']) {
    const result = spawnSync(require('electron'), [path.join(__dirname, 'qa', audit), '--no-sandbox', '--disable-gpu'], {
      stdio: 'inherit', windowsHide: true, env: { ...process.env, MARKDOWN_VISION_GFM_SPEC: path.resolve(process.argv[2]), MARKDOWN_VISION_GFM_PROFILE: profile }
    });
    if (result.error) throw result.error;
    if (result.status !== 0) { process.exitCode = result.status ?? 1; break; }
  }
} finally {
  fs.rmSync(profile, { recursive: true, force: true });
}
