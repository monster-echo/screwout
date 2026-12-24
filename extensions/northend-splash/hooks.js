'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const PATCH_SCRIPT = path.resolve(__dirname, '../../tools/apply_brand_splash_ci.py');

exports.onAfterBuild = async function (options, result) {
    try {
        const projectRoot = (typeof Editor !== 'undefined' && Editor.Project && Editor.Project.path)
            ? Editor.Project.path
            : process.cwd();

        if (!fs.existsSync(path.join(projectRoot, 'brand.json'))) {
            return;
        }
        if (!fs.existsSync(PATCH_SCRIPT)) {
            console.warn('[northend-splash] Patch script not found:', PATCH_SCRIPT);
            return;
        }

        const out = execFileSync('python3', [PATCH_SCRIPT, projectRoot], {
            encoding: 'utf8',
            timeout: 30000,
        });
        console.log('[northend-splash] Applied brand splash automatically:\n' + out.trim());
    } catch (err) {
        console.warn('[northend-splash] Failed to patch brand splash:', err && err.message ? err.message : err);
    }
};
