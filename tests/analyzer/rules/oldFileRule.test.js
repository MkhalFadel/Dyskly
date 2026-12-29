const test = require('node:test');
const assert = require('node:assert/strict');
const {
   identifyOldFiles
} = require('../../../src/analyzer/rules/oldFileRule');

const DAY = 24 * 60 * 60 * 1000;

function createDirectory({
   path = '/root',
   name = 'root',
   size = 0,
   files = [],
   directories = [],
   skipped = [],
   errors = []
} = {}) {
   return {
      path,
      name,
      size,
      type: 'directory',
      files,
      directories,
      skipped,
      errors
   };
}

function createFile(name, mtime, size = 1, path = `/root/${name}`) {
   return {
      path,
      name,
      size,
      type: 'file',
      mtime
   };
}

test('returns no files for an empty scan result', () => {
   assert.deepEqual(identifyOldFiles(createDirectory(), {
      olderThanDays: 90,
      now: 100 * DAY
   }), []);
});

test('includes files exactly at and above the threshold but excludes younger files', () => {
   const now = 100 * DAY;
   const scanResult = createDirectory({
      files: [
         createFile('below.txt', now - 89 * DAY),
         createFile('exact.txt', now - 90 * DAY),
         createFile('above.txt', now - 91 * DAY)
      ]
   });

   assert.deepEqual(identifyOldFiles(scanResult, {
      olderThanDays: 90,
      now
   }).map(file => file.path), [
      '/root/above.txt',
      '/root/exact.txt'
   ]);
});

test('excludes future modification times', () => {
   const now = 100 * DAY;
   const scanResult = createDirectory({
      files: [
         createFile('future.txt', now + DAY),
         createFile('old.txt', now - 10 * DAY)
      ]
   });

   assert.deepEqual(identifyOldFiles(scanResult, {
      olderThanDays: 10,
      now
   }).map(file => file.path), ['/root/old.txt']);
});

test('rejects invalid, missing, and out-of-range modification times', () => {
   const invalidFiles = [
      createFile('missing.txt', undefined),
      createFile('string.txt', String(100 * DAY)),
      createFile('nan.txt', Number.NaN),
      createFile('out-of-range.txt', Number.MAX_VALUE),
      createFile('negative.txt', -1)
   ];

   for (const file of invalidFiles) {
      assert.throws(() => identifyOldFiles(createDirectory({
         files: [file]
      }), {
         now: 100 * DAY
      }), {
         code: 'ERR_INVALID_SCAN_RESULT',
         name: 'TypeError'
      });
   }
});

test('recursively includes old files from nested directories', () => {
   const now = 100 * DAY;
   const scanResult = createDirectory({
      directories: [
         createDirectory({
            path: '/root/nested',
            name: 'nested',
            directories: [
               createDirectory({
                  path: '/root/nested/deep',
                  name: 'deep',
                  files: [
                     createFile(
                        'deep.txt',
                        now - 20 * DAY,
                        7,
                        '/root/nested/deep/deep.txt'
                     )
                  ]
               })
            ]
         })
      ]
   });

   assert.deepEqual(identifyOldFiles(scanResult, {
      olderThanDays: 10,
      now
   }), [{
      path: '/root/nested/deep/deep.txt',
      name: 'deep.txt',
      size: 7,
      modifiedAt: new Date(now - 20 * DAY).toISOString(),
      ageInDays: 20
   }]);
});

test('supports custom thresholds and reference timestamps', () => {
   const now = 100 * DAY;
   const scanResult = createDirectory({
      files: [
         createFile('at.txt', now - 2 * DAY),
         createFile('below.txt', now - DAY)
      ]
   });

   assert.deepEqual(identifyOldFiles(scanResult, {
      olderThanDays: 2,
      now
   }).map(file => file.path), ['/root/at.txt']);
});

test('supports a zero-day threshold', () => {
   const now = 100 * DAY;
   const scanResult = createDirectory({
      files: [
         createFile('now.txt', now),
         createFile('future.txt', now + 1)
      ]
   });

   assert.deepEqual(identifyOldFiles(scanResult, {
      olderThanDays: 0,
      now
   }).map(file => file.path), ['/root/now.txt']);
});

test('returns ISO timestamps and fractional age in days', () => {
   const now = 100 * DAY + 12 * 60 * 60 * 1000;
   const modifiedAt = now - 2.5 * DAY;
   const scanResult = createDirectory({
      files: [createFile('old.txt', modifiedAt, 3)]
   });

   assert.deepEqual(identifyOldFiles(scanResult, {
      olderThanDays: 2,
      now
   }), [{
      path: '/root/old.txt',
      name: 'old.txt',
      size: 3,
      modifiedAt: new Date(modifiedAt).toISOString(),
      ageInDays: 2.5
   }]);
});

test('sorts by age descending and path ascending for equal ages', () => {
   const now = 100 * DAY;
   const scanResult = createDirectory({
      files: [
         createFile('zeta.txt', now - 20 * DAY),
         createFile('beta.txt', now - 30 * DAY),
         createFile('alpha.txt', now - 30 * DAY)
      ]
   });

   assert.deepEqual(identifyOldFiles(scanResult, {
      olderThanDays: 1,
      now
   }).map(file => file.path), [
      '/root/alpha.txt',
      '/root/beta.txt',
      '/root/zeta.txt'
   ]);
});

test('rejects invalid options with stable error codes', () => {
   const scanResult = createDirectory();

   for (const options of [null, [], 'options', 1]) {
      assert.throws(() => identifyOldFiles(scanResult, options), {
         code: 'ERR_INVALID_OLD_FILE_OPTIONS',
         name: 'TypeError'
      });
   }

   for (const olderThanDays of [-1, NaN, Infinity, '90', null]) {
      assert.throws(() => identifyOldFiles(scanResult, { olderThanDays }), {
         code: 'ERR_INVALID_OLD_FILE_THRESHOLD',
         name: 'TypeError'
      });
   }

   for (const now of [-1, NaN, Infinity, '100', null]) {
      assert.throws(() => identifyOldFiles(scanResult, { now }), {
         code: 'ERR_INVALID_OLD_FILE_REFERENCE_TIME',
         name: 'TypeError'
      });
   }
});

test('rejects malformed scan results at multiple nesting levels', () => {
   const malformedResults = [
      null,
      [],
      {},
      createDirectory({ files: [{}] }),
      createDirectory({ directories: [{}] }),
      createDirectory({
         directories: [
            createDirectory({ files: [createFile('bad.txt', NaN)] })
         ]
      }),
      createDirectory({
         directories: [
            createDirectory({ directories: null })
         ]
      })
   ];

   for (const scanResult of malformedResults) {
      assert.throws(() => identifyOldFiles(scanResult, {
         now: 100 * DAY
      }), {
         code: 'ERR_INVALID_SCAN_RESULT',
         name: 'TypeError'
      });
   }
});

test('does not mutate the scan result', () => {
   const scanResult = createDirectory({
      files: [createFile('old.txt', 10 * DAY)]
   });
   const original = structuredClone(scanResult);

   identifyOldFiles(scanResult, {
      olderThanDays: 5,
      now: 100 * DAY
   });

   assert.deepEqual(scanResult, original);
});

test('returns independent result objects', () => {
   const file = createFile('old.txt', 10 * DAY);
   const scanResult = createDirectory({ files: [file] });
   const result = identifyOldFiles(scanResult, {
      olderThanDays: 5,
      now: 100 * DAY
   });

   file.path = '/root/changed.txt';
   file.size = 100;

   assert.deepEqual(result, [{
      path: '/root/old.txt',
      name: 'old.txt',
      size: 1,
      modifiedAt: new Date(10 * DAY).toISOString(),
      ageInDays: 90
   }]);
});
