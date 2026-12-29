const test = require('node:test');
const assert = require('node:assert/strict');
const {
   identifyLargestDirectories
} = require('../../../src/analyzer/rules/largeDirectoryRule');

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

function createFile(path, size) {
   return {
      path,
      name: path.slice(path.lastIndexOf('/') + 1),
      size,
      type: 'file'
   };
}

test('returns no directories for an empty tree', () => {
   assert.deepEqual(identifyLargestDirectories(createDirectory()), []);
});

test('excludes the root and includes nested directories at every depth', () => {
   const scanResult = createDirectory({
      path: '/root',
      size: 30,
      directories: [
         createDirectory({
            path: '/root/child',
            name: 'child',
            size: 20,
            directories: [
               createDirectory({
                  path: '/root/child/grandchild',
                  name: 'grandchild',
                  size: 10
               })
            ]
         })
      ]
   });

   assert.deepEqual(identifyLargestDirectories(scanResult), [
      { path: '/root/child', name: 'child', size: 20 },
      { path: '/root/child/grandchild', name: 'grandchild', size: 10 }
   ]);
});

test('returns at most five directories ordered by size descending', () => {
   const scanResult = createDirectory({
      directories: [
         createDirectory({ path: '/root/one', name: 'one', size: 10 }),
         createDirectory({ path: '/root/two', name: 'two', size: 60 }),
         createDirectory({ path: '/root/three', name: 'three', size: 30 }),
         createDirectory({ path: '/root/four', name: 'four', size: 50 }),
         createDirectory({ path: '/root/five', name: 'five', size: 20 }),
         createDirectory({ path: '/root/six', name: 'six', size: 40 }),
         createDirectory({ path: '/root/seven', name: 'seven', size: 5 })
      ]
   });

   assert.deepEqual(identifyLargestDirectories(scanResult), [
      { path: '/root/two', name: 'two', size: 60 },
      { path: '/root/four', name: 'four', size: 50 },
      { path: '/root/six', name: 'six', size: 40 },
      { path: '/root/three', name: 'three', size: 30 },
      { path: '/root/five', name: 'five', size: 20 }
   ]);
});

test('orders equal-sized directories by path ascending', () => {
   const scanResult = createDirectory({
      directories: [
         createDirectory({ path: '/root/zeta', name: 'zeta', size: 12 }),
         createDirectory({ path: '/root/alpha', name: 'alpha', size: 12 }),
         createDirectory({ path: '/root/beta', name: 'beta', size: 12 })
      ]
   });

   assert.deepEqual(
      identifyLargestDirectories(scanResult).map(directory => directory.path),
      ['/root/alpha', '/root/beta', '/root/zeta']
   );
});

test('supports custom limits including zero', () => {
   const scanResult = createDirectory({
      directories: [
         createDirectory({ path: '/root/one', name: 'one', size: 10 }),
         createDirectory({ path: '/root/two', name: 'two', size: 20 }),
         createDirectory({ path: '/root/three', name: 'three', size: 30 })
      ]
   });

   assert.deepEqual(identifyLargestDirectories(scanResult, 2), [
      { path: '/root/three', name: 'three', size: 30 },
      { path: '/root/two', name: 'two', size: 20 }
   ]);
   assert.deepEqual(identifyLargestDirectories(scanResult, 0), []);
});

test('rejects invalid limits with a stable error code', () => {
   for (const limit of [-1, 1.5, NaN, Infinity, '5', null, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => identifyLargestDirectories(createDirectory(), limit), {
         code: 'ERR_INVALID_LARGE_DIRECTORY_LIMIT',
         name: 'TypeError'
      });
   }
});

test('rejects malformed scan results with a stable error code', () => {
   const malformedResults = [
      null,
      [],
      {},
      createDirectory({ directories: [{}] }),
      createDirectory({ directories: [createDirectory({ size: -1 })] }),
      createDirectory({ files: [createFile('/root/bad.txt', NaN)] }),
      createDirectory({ directories: null })
   ];

   for (const scanResult of malformedResults) {
      assert.throws(() => identifyLargestDirectories(scanResult), {
         code: 'ERR_INVALID_SCAN_RESULT',
         name: 'TypeError'
      });
   }
});

test('does not mutate the scan result or its nested objects', () => {
   const scanResult = createDirectory({
      size: 40,
      files: [createFile('/root/file.txt', 10)],
      directories: [
         createDirectory({
            path: '/root/nested',
            name: 'nested',
            size: 30,
            directories: [
               createDirectory({
                  path: '/root/nested/deep',
                  name: 'deep',
                  size: 20
               })
            ]
         })
      ]
   });
   const original = structuredClone(scanResult);

   identifyLargestDirectories(scanResult);

   assert.deepEqual(scanResult, original);
});

test('returns independent directory objects', () => {
   const nestedDirectory = createDirectory({
      path: '/root/nested',
      name: 'nested',
      size: 10
   });
   const scanResult = createDirectory({ directories: [nestedDirectory] });
   const result = identifyLargestDirectories(scanResult);

   nestedDirectory.path = '/root/changed';
   nestedDirectory.size = 100;

   assert.deepEqual(result, [{ path: '/root/nested', name: 'nested', size: 10 }]);
});
