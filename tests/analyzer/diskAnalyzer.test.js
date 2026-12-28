const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeDiskUsage } = require('../../src/analyzer/diskAnalyzer');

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

test('summarizes an empty root directory', () => {
   assert.deepEqual(analyzeDiskUsage(createDirectory()), {
      totalSize: 0,
      fileCount: 0,
      directoryCount: 1,
      skippedCount: 0,
      errorCount: 0,
      largestFiles: []
   });
});

test('counts root files, including zero-byte files', () => {
   const result = createDirectory({
      size: 12,
      files: [
         createFile('/root/larger.txt', 12),
         createFile('/root/empty.txt', 0)
      ]
   });

   assert.deepEqual(analyzeDiskUsage(result), {
      totalSize: 12,
      fileCount: 2,
      directoryCount: 1,
      skippedCount: 0,
      errorCount: 0,
      largestFiles: [
         { path: '/root/larger.txt', name: 'larger.txt', size: 12 },
         { path: '/root/empty.txt', name: 'empty.txt', size: 0 }
      ]
   });
});

test('counts nested files, directories, skipped entries, and errors', () => {
   const result = createDirectory({
      size: 47,
      files: [createFile('/root/root.txt', 7)],
      skipped: [{
         path: '/root/link',
         name: 'link',
         type: 'symlink',
         reason: 'Symbolic links are not followed'
      }],
      errors: [{
         path: '/root/unreadable',
         code: 'EACCES',
         message: 'Permission denied'
      }],
      directories: [
         createDirectory({
            path: '/root/child',
            name: 'child',
            size: 40,
            files: [createFile('/root/child/child.txt', 40)],
            skipped: [{
               path: '/root/child/pipe',
               name: 'pipe',
               type: 'fifo',
               reason: 'Unsupported filesystem object (fifo)'
            }],
            errors: [{
               path: '/root/child/vanished.txt',
               code: 'ENOENT',
               message: 'No such file or directory'
            }]
         })
      ]
   });

   assert.deepEqual(analyzeDiskUsage(result), {
      totalSize: 47,
      fileCount: 2,
      directoryCount: 2,
      skippedCount: 2,
      errorCount: 2,
      largestFiles: [
         { path: '/root/child/child.txt', name: 'child.txt', size: 40 },
         { path: '/root/root.txt', name: 'root.txt', size: 7 }
      ]
   });
});

test('returns the five largest files in deterministic order', () => {
   const result = createDirectory({
      size: 25,
      files: [
         createFile('/root/zeta.txt', 5),
         createFile('/root/beta.txt', 5),
         createFile('/root/epsilon.txt', 5),
         createFile('/root/alpha.txt', 10),
         createFile('/root/delta.txt', 0),
         createFile('/root/gamma.txt', 5),
         createFile('/root/eta.txt', 0)
      ]
   });

   assert.deepEqual(analyzeDiskUsage(result).largestFiles, [
      { path: '/root/alpha.txt', name: 'alpha.txt', size: 10 },
      { path: '/root/beta.txt', name: 'beta.txt', size: 5 },
      { path: '/root/epsilon.txt', name: 'epsilon.txt', size: 5 },
      { path: '/root/gamma.txt', name: 'gamma.txt', size: 5 },
      { path: '/root/zeta.txt', name: 'zeta.txt', size: 5 }
   ]);
});

test('returns fewer than five files when fewer are present', () => {
   const result = createDirectory({
      files: [
         createFile('/root/second.txt', 2),
         createFile('/root/first.txt', 1)
      ],
      size: 3
   });

   assert.equal(analyzeDiskUsage(result).largestFiles.length, 2);
});

test('does not mutate the scan result or its nested objects', () => {
   const result = createDirectory({
      size: 3,
      files: [
         createFile('/root/z.txt', 1),
         createFile('/root/a.txt', 2)
      ],
      directories: [
         createDirectory({
            path: '/root/nested',
            name: 'nested',
            size: 0
         })
      ]
   });
   const original = structuredClone(result);

   analyzeDiskUsage(result);

   assert.deepEqual(result, original);
});

test('rejects invalid and malformed scan results with a stable error code', () => {
   for (const result of [
      null,
      {},
      createDirectory({ size: -1 }),
      createDirectory({ files: [createFile('/root/bad.txt', NaN)] }),
      createDirectory({ directories: [{}] })
   ]) {
      assert.throws(() => analyzeDiskUsage(result), {
         code: 'ERR_INVALID_SCAN_RESULT',
         name: 'TypeError'
      });
   }
});
