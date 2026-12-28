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
      largestFiles: [],
      recommendations: []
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
      ],
      recommendations: []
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
      ],
      recommendations: []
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
      size: 100 * 1024 * 1024 + 2,
      files: [
         createFile('/root/z.txt', 100 * 1024 * 1024),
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

test('recommends files at or above the default threshold', () => {
   const threshold = 100 * 1024 * 1024;
   const result = createDirectory({
      size: threshold * 3,
      files: [
         createFile('/root/below.bin', threshold - 1),
         createFile('/root/at.bin', threshold),
         createFile('/root/above.bin', threshold + 1)
      ]
   });

   assert.deepEqual(analyzeDiskUsage(result).recommendations, [
      {
         type: 'large-file',
         path: '/root/above.bin',
         name: 'above.bin',
         size: threshold + 1,
         reason: `File is at least ${threshold} bytes; review it to determine whether it is still needed.`
      },
      {
         type: 'large-file',
         path: '/root/at.bin',
         name: 'at.bin',
         size: threshold,
         reason: `File is at least ${threshold} bytes; review it to determine whether it is still needed.`
      }
   ]);
});

test('uses a configurable large-file threshold', () => {
   const result = createDirectory({
      size: 60,
      files: [
         createFile('/root/below.bin', 19),
         createFile('/root/at.bin', 20),
         createFile('/root/above.bin', 40)
      ]
   });

   assert.deepEqual(
      analyzeDiskUsage(result, { largeFileThreshold: 20 }).recommendations.map(file => file.path),
      ['/root/above.bin', '/root/at.bin']
   );
});

test('identifies qualifying files nested in directories', () => {
   const threshold = 100 * 1024 * 1024;
   const result = createDirectory({
      size: threshold,
      directories: [
         createDirectory({
            path: '/root/nested',
            name: 'nested',
            size: threshold,
            files: [createFile('/root/nested/large.bin', threshold)]
         })
      ]
   });

   assert.deepEqual(analyzeDiskUsage(result).recommendations.map(file => file.path), [
      '/root/nested/large.bin'
   ]);
});

test('does not treat a large directory as a large file', () => {
   const result = createDirectory({
      directories: [
         createDirectory({
            path: '/root/large-directory',
            name: 'large-directory',
            size: 500 * 1024 * 1024
         })
      ]
   });

   assert.deepEqual(analyzeDiskUsage(result).recommendations, []);
});

test('returns no recommendations for an empty scan result', () => {
   assert.deepEqual(analyzeDiskUsage(createDirectory()).recommendations, []);
});

test('rejects invalid large-file thresholds with a stable error code', () => {
   const result = createDirectory();

   for (const largeFileThreshold of [-1, NaN, Infinity, '100', null]) {
      assert.throws(() => analyzeDiskUsage(result, { largeFileThreshold }), {
         code: 'ERR_INVALID_LARGE_FILE_THRESHOLD',
         name: 'TypeError'
      });
   }
});

test('rejects invalid analyzer options', () => {
   for (const options of [null, 1, 'options']) {
      assert.throws(() => analyzeDiskUsage(createDirectory(), options), {
         code: 'ERR_INVALID_ANALYZER_OPTIONS',
         name: 'TypeError'
      });
   }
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
