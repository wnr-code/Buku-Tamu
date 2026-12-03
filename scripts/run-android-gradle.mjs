import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const task = process.argv[2];
const allowedTasks = new Set(['assembleDebug', 'assembleRelease', 'bundleRelease']);
if (!allowedTasks.has(task)) {
  console.error(`Usage: node scripts/run-android-gradle.mjs ${[...allowedTasks].join('|')}`);
  process.exit(2);
}

const windows = process.platform === 'win32';
const wrapper = windows ? 'gradlew.bat' : './gradlew';
const result = spawnSync(wrapper, [task], {
  cwd: resolve('android'),
  env: process.env,
  shell: windows,
  stdio: 'inherit',
});

if (result.error) {
  console.error(`Could not start Android Gradle wrapper: ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
