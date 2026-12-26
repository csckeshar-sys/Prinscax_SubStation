const fs = require('node:fs');
const path = require('node:path');

const gradleFile = path.join(
  __dirname,
  '..',
  'node_modules',
  'react-native-wifi-reborn',
  'android',
  'build.gradle',
);
const original = fs.readFileSync(gradleFile, 'utf8');
const fixes = [
  [
    'rootProject.ext.has(prop) ? rootProject.ext.get(prop) : fallback',
    'rootProject.ext.properties.containsKey(prop) ? rootProject.ext.properties.get(prop) : fallback',
  ],
  [
    'compileSdkVersion safeExtGet(compileSdkVersion, 31)',
    "compileSdkVersion safeExtGet('compileSdkVersion', 31)",
  ],
  [
    'minSdkVersion safeExtGet(minSdkVersion, 21)',
    "minSdkVersion safeExtGet('minSdkVersion', 21)",
  ],
  [
    'targetSdkVersion safeExtGet(targetSdkVersion, 31)',
    "targetSdkVersion safeExtGet('targetSdkVersion', 31)",
  ],
];

let patched = original;
for (const [before, after] of fixes) {
  if (patched.includes(after)) continue;
  if (!patched.includes(before)) {
    throw new Error(`Unexpected react-native-wifi-reborn Gradle file: ${gradleFile}`);
  }
  patched = patched.replace(before, after);
}

if (patched !== original) fs.writeFileSync(gradleFile, patched);
