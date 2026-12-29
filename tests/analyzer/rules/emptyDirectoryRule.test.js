const test = require('node:test');
const assert = require('node:assert/strict');
const {
   identifyEmptyDirectories
} = require('../../../src/analyzer/rules/emptyDirectoryRule');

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

function createFile(path, size = 1) {
   return {
      path,
      name: path.slice(path.lastIndexOf('/') + 1),
      size,
      type: 'file'
   };
}

test('returns no directories for an empty root', () => {
   assert.deepEqual(identifyEmptyDirectories(createDirectory()), []);
});

test('identifies one empty child directory', () => {
   const scanResult = createDirectory({
      directories: [
         createDirectory({
            path: '/root/empty',
            name: 'empty'
         })
      ]
   });

   assert.deepEqual(identifyEmptyDirectories(scanResult), [
      { path: '/root/empty', name: 'empty' }
   ]);
});

test('identifies multiple empty directories', () => {
   const scanResult = createDirectory({
      directories: [
         createDirectory({ path: '/root/second', name: 'second' }),
         createDirectory({ path: '/root/first', name: 'first' })
      ]
   });

   assert.deepEqual(identifyEmptyDirectories(scanResult), [
      { path: '/root/first', name: 'first' },
      { path: '/root/second', name: 'second' }
   ]);
});

test('identifies nested empty directories', () => {
   const scanResult = createDirectory({
      directories: [
         createDirectory({
            path: '/root/parent',
            name: 'parent',
            directories: [
               createDirectory({
                  path: '/root/parent/child',
                  name: 'child',
                  directories: [
                     createDirectory({
                        path: '/root/parent/child/grandchild',
                        name: 'grandchild'
                     })
                  ]
               })
            ]
         })
      ]
   });

   assert.deepEqual(identifyEmptyDirectories(scanResult), [
      { path: '/root/parent/child/grandchild', name: 'grandchild' }
   ]);
});

test('does not report a parent containing an empty child', () => {
   const scanResult = createDirectory({
      directories: [
         createDirectory({
            path: '/root/parent',
            name: 'parent',
            directories: [
               createDirectory({
                  path: '/root/parent/child',
                  name: 'child'
               })
            ]
         })
      ]
   });

   assert.deepEqual(identifyEmptyDirectories(scanResult), [
      { path: '/root/parent/child', name: 'child' }
   ]);
});

test('excludes directories containing files', () => {
   const scanResult = createDirectory({
      directories: [
         createDirectory({
            path: '/root/not-empty',
            name: 'not-empty',
            files: [createFile('/root/not-empty/file.txt')]
         })
      ]
   });

   assert.deepEqual(identifyEmptyDirectories(scanResult), []);
});

test('excludes directories containing child directories', () => {
   const scanResult = createDirectory({
      directories: [
         createDirectory({
            path: '/root/parent',
            name: 'parent',
            directories: [
               createDirectory({
                  path: '/root/parent/child',
                  name: 'child'
               })
            ]
         })
      ]
   });

   assert.deepEqual(identifyEmptyDirectories(scanResult), [
      { path: '/root/parent/child', name: 'child' }
   ]);
});

test('excludes directories containing skipped entries', () => {
   const scanResult = createDirectory({
      directories: [
         createDirectory({
            path: '/root/skipped',
            name: 'skipped',
            skipped: [{
               path: '/root/skipped/link',
               name: 'link',
               type: 'symlink',
               reason: 'Symbolic links are not followed'
            }]
         })
      ]
   });

   assert.deepEqual(identifyEmptyDirectories(scanResult), []);
});

test('excludes directories containing scan errors', () => {
   const scanResult = createDirectory({
      directories: [
         createDirectory({
            path: '/root/error',
            name: 'error',
            errors: [{
               path: '/root/error/missing',
               code: 'ENOENT',
               message: 'No such file or directory'
            }]
         })
      ]
   });

   assert.deepEqual(identifyEmptyDirectories(scanResult), []);
});

test('sorts empty directories by path in ascending lexical order', () => {
   const scanResult = createDirectory({
      directories: [
         createDirectory({ path: '/root/zeta', name: 'zeta' }),
         createDirectory({ path: '/root/alpha', name: 'alpha' }),
         createDirectory({ path: '/root/beta', name: 'beta' })
      ]
   });

   assert.deepEqual(identifyEmptyDirectories(scanResult), [
      { path: '/root/alpha', name: 'alpha' },
      { path: '/root/beta', name: 'beta' },
      { path: '/root/zeta', name: 'zeta' }
   ]);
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
      assert.throws(() => identifyEmptyDirectories(scanResult), {
         code: 'ERR_INVALID_SCAN_RESULT',
         name: 'TypeError'
      });
   }
});

test('does not mutate the scan result', () => {
   const scanResult = createDirectory({
      directories: [
         createDirectory({
            path: '/root/empty',
            name: 'empty'
         })
      ]
   });
   const original = structuredClone(scanResult);

   identifyEmptyDirectories(scanResult);

   assert.deepEqual(scanResult, original);
});

test('returns independent objects', () => {
   const child = createDirectory({
      path: '/root/empty',
      name: 'empty'
   });
   const scanResult = createDirectory({ directories: [child] });
   const result = identifyEmptyDirectories(scanResult);

   child.path = '/root/changed';
   child.name = 'changed';

   assert.deepEqual(result, [{ path: '/root/empty', name: 'empty' }]);
});
