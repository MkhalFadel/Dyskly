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

function createFile(path, size, mtime = Date.now()) {
   return {
      path,
      name: path.slice(path.lastIndexOf('/') + 1),
      size,
      type: 'file',
      mtime
   };
}

test('summarizes an empty root directory', () => {
   assert.deepEqual(analyzeDiskUsage(createDirectory()), {
      totalSize: 0,
      fileCount: 0,
      directoryCount: 1,
      skippedCount: 0,
      errorCount: 0,
      duplicateHashErrors: 0,
      largestFiles: [],
      largestDirectories: [],
      emptyDirectories: [],
      fileExtensions: [],
      oldFiles: [],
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
      duplicateHashErrors: 0,
      largestFiles: [
         { path: '/root/larger.txt', name: 'larger.txt', size: 12 },
         { path: '/root/empty.txt', name: 'empty.txt', size: 0 }
      ],
      largestDirectories: [],
      emptyDirectories: [],
      fileExtensions: [
         { extension: '.txt', fileCount: 2, totalSize: 12 }
      ],
      oldFiles: [],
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
      duplicateHashErrors: 0,
      largestFiles: [
         { path: '/root/child/child.txt', name: 'child.txt', size: 40 },
         { path: '/root/root.txt', name: 'root.txt', size: 7 }
      ],
      largestDirectories: [
         { path: '/root/child', name: 'child', size: 40 }
      ],
      emptyDirectories: [],
      fileExtensions: [
         { extension: '.txt', fileCount: 2, totalSize: 47 }
      ],
      oldFiles: [],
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

test('returns an empty oldFiles array when no files meet the default threshold', () => {
   const now = 100 * 24 * 60 * 60 * 1000;
   const result = createDirectory({
      files: [
         createFile('/root/recent.txt', 4, now - 89 * 24 * 60 * 60 * 1000)
      ]
   });

   assert.deepEqual(analyzeDiskUsage(result, { now }).oldFiles, []);
});

test('reports nested old files using the default threshold', () => {
   const now = 100 * 24 * 60 * 60 * 1000;
   const result = createDirectory({
      directories: [
         createDirectory({
            path: '/root/nested',
            name: 'nested',
            files: [
               createFile(
                  '/root/nested/old.txt',
                  6,
                  now - 90 * 24 * 60 * 60 * 1000
               )
            ]
         })
      ]
   });

   assert.deepEqual(analyzeDiskUsage(result, { now }).oldFiles, [{
      path: '/root/nested/old.txt',
      name: 'old.txt',
      size: 6,
      modifiedAt: new Date(now - 90 * 24 * 60 * 60 * 1000).toISOString(),
      ageInDays: 90
   }]);
});

test('uses a custom old-file threshold', () => {
   const now = 100 * 24 * 60 * 60 * 1000;
   const result = createDirectory({
      files: [
         createFile('/root/at.txt', 2, now - 10 * 24 * 60 * 60 * 1000),
         createFile('/root/below.txt', 3, now - 9 * 24 * 60 * 60 * 1000)
      ]
   });

   assert.deepEqual(
      analyzeDiskUsage(result, {
         oldFileThreshold: 10,
         now
      }).oldFiles.map(file => file.path),
      ['/root/at.txt']
   );
});

test('rejects invalid old-file thresholds with a stable error code', () => {
   const result = createDirectory();

   for (const oldFileThreshold of [-1, NaN, Infinity, '90', null]) {
      assert.throws(() => analyzeDiskUsage(result, { oldFileThreshold }), {
         code: 'ERR_INVALID_OLD_FILE_THRESHOLD',
         name: 'TypeError'
      });
   }
});

test('reports one empty child directory', () => {
   const result = createDirectory({
      directories: [
         createDirectory({
            path: '/root/empty',
            name: 'empty'
         })
      ]
   });

   assert.deepEqual(analyzeDiskUsage(result).emptyDirectories, [
      { path: '/root/empty', name: 'empty' }
   ]);
});

test('reports multiple nested empty directories in deterministic order', () => {
   const result = createDirectory({
      directories: [
         createDirectory({
            path: '/root/zeta',
            name: 'zeta'
         }),
         createDirectory({
            path: '/root/parent',
            name: 'parent',
            directories: [
               createDirectory({
                  path: '/root/parent/alpha',
                  name: 'alpha'
               })
            ]
         })
      ]
   });

   assert.deepEqual(analyzeDiskUsage(result).emptyDirectories, [
      { path: '/root/parent/alpha', name: 'alpha' },
      { path: '/root/zeta', name: 'zeta' }
   ]);
});

test('excludes directories containing files, skipped entries, or scan errors', () => {
   const result = createDirectory({
      directories: [
         createDirectory({
            path: '/root/files',
            name: 'files',
            files: [createFile('/root/files/file.txt', 1)]
         }),
         createDirectory({
            path: '/root/skipped',
            name: 'skipped',
            skipped: [{
               path: '/root/skipped/link',
               name: 'link',
               type: 'symlink',
               reason: 'Symbolic links are not followed'
            }]
         }),
         createDirectory({
            path: '/root/errors',
            name: 'errors',
            errors: [{
               path: '/root/errors/missing.txt',
               code: 'ENOENT',
               message: 'Missing'
            }]
         }),
         createDirectory({
            path: '/root/empty',
            name: 'empty'
         })
      ]
   });

   assert.deepEqual(analyzeDiskUsage(result).emptyDirectories, [
      { path: '/root/empty', name: 'empty' }
   ]);
});

test('keeps empty directories separate from recommendations', () => {
   const result = createDirectory({
      directories: [
         createDirectory({
            path: '/root/empty',
            name: 'empty'
         })
      ]
   });

   const summary = analyzeDiskUsage(result);

   assert.deepEqual(summary.emptyDirectories, [
      { path: '/root/empty', name: 'empty' }
   ]);
   assert.deepEqual(summary.recommendations, []);
});

test('includes extension groups in the summary and keeps them separate from recommendations', () => {
   const result = createDirectory({
      files: [
         createFile('/root/one.JS', 2),
         createFile('/root/two.js', 3),
         createFile('/root/README', 4)
      ],
      directories: [
         createDirectory({
            path: '/root/nested',
            name: 'nested',
            files: [
               createFile('/root/nested/deep.txt', 5)
            ]
         })
      ]
   });

   const summary = analyzeDiskUsage(result);

   assert.deepEqual(summary.fileExtensions, [
      { extension: '.js', fileCount: 2, totalSize: 5 },
      { extension: '.txt', fileCount: 1, totalSize: 5 },
      { extension: null, fileCount: 1, totalSize: 4 }
   ]);
   assert.deepEqual(summary.recommendations, []);
});

test('includes nested largest directories and excludes the root', () => {
   const result = createDirectory({
      path: '/root',
      name: 'root',
      size: 100,
      directories: [
         createDirectory({
            path: '/root/nested',
            name: 'nested',
            size: 60,
            directories: [
               createDirectory({
                  path: '/root/nested/deep',
                  name: 'deep',
                  size: 20
               })
            ]
         }),
         createDirectory({
            path: '/root/other',
            name: 'other',
            size: 40
         })
      ]
   });

   assert.deepEqual(analyzeDiskUsage(result).largestDirectories, [
      { path: '/root/nested', name: 'nested', size: 60 },
      { path: '/root/other', name: 'other', size: 40 },
      { path: '/root/nested/deep', name: 'deep', size: 20 }
   ]);
});

test('returns only five largest directories with deterministic ordering', () => {
   const result = createDirectory({
      directories: [
         createDirectory({ path: '/root/zeta', name: 'zeta', size: 20 }),
         createDirectory({ path: '/root/alpha', name: 'alpha', size: 20 }),
         createDirectory({ path: '/root/six', name: 'six', size: 10 }),
         createDirectory({ path: '/root/two', name: 'two', size: 60 }),
         createDirectory({ path: '/root/five', name: 'five', size: 30 }),
         createDirectory({ path: '/root/four', name: 'four', size: 40 }),
         createDirectory({ path: '/root/three', name: 'three', size: 50 })
      ]
   });

   assert.deepEqual(analyzeDiskUsage(result).largestDirectories, [
      { path: '/root/two', name: 'two', size: 60 },
      { path: '/root/three', name: 'three', size: 50 },
      { path: '/root/four', name: 'four', size: 40 },
      { path: '/root/five', name: 'five', size: 30 },
      { path: '/root/alpha', name: 'alpha', size: 20 }
   ]);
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

test('includes duplicate recommendations and hash error counts when provided', () => {
   const scanResult = createDirectory({
      files: [
         createFile('/root/one.txt', 8),
         createFile('/root/two.txt', 8)
      ],
      size: 16,
      errors: [{
         path: '/root/scanner-error.txt',
         code: 'EACCES',
         message: 'Permission denied'
      }]
   });
   const duplicateHashResult = {
      algorithm: 'sha256',
      hashes: [
         { path: '/root/two.txt', name: 'two.txt', size: 8, digest: 'a'.repeat(64) },
         { path: '/root/one.txt', name: 'one.txt', size: 8, digest: 'a'.repeat(64) }
      ],
      errors: [
         { path: '/root/hash-error-one.txt', code: 'EACCES', message: 'Permission denied', stage: 'hash' },
         { path: '/root/hash-error-two.txt', code: 'ENOENT', message: 'File disappeared', stage: 'hash' }
      ]
   };

   const result = analyzeDiskUsage(scanResult, { duplicateHashResult });

   assert.equal(result.errorCount, 1);
   assert.equal(result.duplicateHashErrors, 2);
   assert.deepEqual(result.emptyDirectories, []);
   assert.deepEqual(result.recommendations, [{
      type: 'duplicate-file',
      size: 8,
      hash: { algorithm: 'sha256', digest: 'a'.repeat(64) },
      files: [
         { path: '/root/one.txt', name: 'one.txt', size: 8 },
         { path: '/root/two.txt', name: 'two.txt', size: 8 }
      ],
      reason: 'These files have matching sizes and SHA-256 content hashes; review them before taking action.'
   }]);
});

test('returns no duplicate recommendations when provided hashes have no matches', () => {
   const result = analyzeDiskUsage(createDirectory(), {
      duplicateHashResult: {
         algorithm: 'sha256',
         hashes: [
            { path: '/root/one.txt', name: 'one.txt', size: 4, digest: 'a'.repeat(64) },
            { path: '/root/two.txt', name: 'two.txt', size: 4, digest: 'b'.repeat(64) }
         ],
         errors: []
      }
   });

   assert.deepEqual(result.recommendations, []);
   assert.equal(result.duplicateHashErrors, 0);
});

test('includes multiple duplicate groups after unchanged large-file recommendations', () => {
   const threshold = 10;
   const scanResult = createDirectory({
      size: 20,
      files: [createFile('/root/large.bin', 20)]
   });
   const duplicateHashResult = {
      algorithm: 'sha256',
      hashes: [
         { path: '/root/z.txt', name: 'z.txt', size: 5, digest: 'b'.repeat(64) },
         { path: '/root/b.txt', name: 'b.txt', size: 5, digest: 'b'.repeat(64) },
         { path: '/root/a.txt', name: 'a.txt', size: 7, digest: 'a'.repeat(64) },
         { path: '/root/c.txt', name: 'c.txt', size: 7, digest: 'a'.repeat(64) },
         { path: '/root/large.bin', name: 'large.bin', size: 20, digest: 'c'.repeat(64) }
      ],
      errors: []
   };

   const result = analyzeDiskUsage(scanResult, {
      largeFileThreshold: threshold,
      duplicateHashResult
   });

   assert.deepEqual(result.recommendations, [
      {
         type: 'large-file',
         path: '/root/large.bin',
         name: 'large.bin',
         size: 20,
         reason: `File is at least ${threshold} bytes; review it to determine whether it is still needed.`
      },
      {
         type: 'duplicate-file',
         size: 7,
         hash: { algorithm: 'sha256', digest: 'a'.repeat(64) },
         files: [
            { path: '/root/a.txt', name: 'a.txt', size: 7 },
            { path: '/root/c.txt', name: 'c.txt', size: 7 }
         ],
         reason: 'These files have matching sizes and SHA-256 content hashes; review them before taking action.'
      },
      {
         type: 'duplicate-file',
         size: 5,
         hash: { algorithm: 'sha256', digest: 'b'.repeat(64) },
         files: [
            { path: '/root/b.txt', name: 'b.txt', size: 5 },
            { path: '/root/z.txt', name: 'z.txt', size: 5 }
         ],
         reason: 'These files have matching sizes and SHA-256 content hashes; review them before taking action.'
      }
   ]);
});

test('propagates duplicate rule validation errors for malformed supplied results', () => {
   for (const [duplicateHashResult, code] of [
      [{ algorithm: 'md5', hashes: [], errors: [] }, 'ERR_UNSUPPORTED_HASH_ALGORITHM'],
      [{ algorithm: 'sha256', hashes: {}, errors: [] }, 'ERR_INVALID_DUPLICATE_HASH_RESULT']
   ]) {
      assert.throws(() => analyzeDiskUsage(createDirectory(), { duplicateHashResult }), {
         code,
         name: 'TypeError'
      });
   }
});

test('rejects an explicitly supplied undefined duplicate hash result', () => {
   assert.throws(() => analyzeDiskUsage(createDirectory(), {
      duplicateHashResult: undefined
   }), {
      code: 'ERR_INVALID_DUPLICATE_HASH_RESULT',
      name: 'TypeError'
   });
});

test('does not mutate scan or duplicate hash results during analysis', () => {
   const scanResult = createDirectory({
      size: 12,
      files: [
         createFile('/root/first.txt', 6),
         createFile('/root/second.txt', 6)
      ]
   });
   const duplicateHashResult = {
      algorithm: 'sha256',
      hashes: [
         { path: '/root/second.txt', name: 'second.txt', size: 6, digest: 'd'.repeat(64) },
         { path: '/root/first.txt', name: 'first.txt', size: 6, digest: 'd'.repeat(64) }
      ],
      errors: []
   };
   const originalScanResult = structuredClone(scanResult);
   const originalDuplicateHashResult = structuredClone(duplicateHashResult);

   analyzeDiskUsage(scanResult, { duplicateHashResult });

   assert.deepEqual(scanResult, originalScanResult);
   assert.deepEqual(duplicateHashResult, originalDuplicateHashResult);
});

test('keeps existing duplicate hash handling unchanged while including extension groups', () => {
   const scanResult = createDirectory({
      files: [
         createFile('/root/one.txt', 4),
         createFile('/root/two.txt', 4)
      ]
   });
   const duplicateHashResult = {
      algorithm: 'sha256',
      hashes: [
         { path: '/root/one.txt', name: 'one.txt', size: 4, digest: 'a'.repeat(64) },
         { path: '/root/two.txt', name: 'two.txt', size: 4, digest: 'a'.repeat(64) }
      ],
      errors: []
   };

   const summary = analyzeDiskUsage(scanResult, { duplicateHashResult });

   assert.equal(summary.duplicateHashErrors, 0);
   assert.deepEqual(summary.fileExtensions, [
      { extension: '.txt', fileCount: 2, totalSize: 8 }
   ]);
   assert.equal(summary.recommendations.length, 1);
   assert.equal(summary.recommendations[0].type, 'duplicate-file');
});

test('does not mutate the duplicate hash result', () => {
   const scanResult = createDirectory();
   const duplicateHashResult = {
      algorithm: 'sha256',
      hashes: [
         {
            path: '/root/one.txt',
            name: 'one.txt',
            size: 4,
            digest: 'a'.repeat(64)
         },
         {
            path: '/root/two.txt',
            name: 'two.txt',
            size: 4,
            digest: 'a'.repeat(64)
         }
      ],
      errors: []
   };
   const original = structuredClone(duplicateHashResult);

   analyzeDiskUsage(scanResult, { duplicateHashResult });

   assert.deepEqual(duplicateHashResult, original);
});
