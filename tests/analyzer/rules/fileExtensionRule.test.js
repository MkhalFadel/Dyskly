const test = require('node:test');
const assert = require('node:assert/strict');
const {
   identifyFileExtensions
} = require('../../../src/analyzer/rules/fileExtensionRule');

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

function createFile(name, size = 1, path = `/root/${name}`) {
   return {
      path,
      name,
      size,
      type: 'file'
   };
}

test('returns no groups for an empty scan result', () => {
   assert.deepEqual(identifyFileExtensions(createDirectory()), []);
});

test('groups files with one extension', () => {
   assert.deepEqual(identifyFileExtensions(createDirectory({
      files: [
         createFile('one.js', 3),
         createFile('two.js', 5)
      ]
   })), [{
      extension: '.js',
      fileCount: 2,
      totalSize: 8
   }]);
});

test('groups multiple extensions and sorts by total size descending', () => {
   const result = identifyFileExtensions(createDirectory({
      files: [
         createFile('small.js', 2),
         createFile('large.json', 10),
         createFile('medium.txt', 5)
      ]
   }));

   assert.deepEqual(result, [
      { extension: '.json', fileCount: 1, totalSize: 10 },
      { extension: '.txt', fileCount: 1, totalSize: 5 },
      { extension: '.js', fileCount: 1, totalSize: 2 }
   ]);
});

test('groups extension matching case-insensitively', () => {
   assert.deepEqual(identifyFileExtensions(createDirectory({
      files: [
         createFile('one.JS', 2),
         createFile('two.js', 3),
         createFile('three.Js', 4)
      ]
   })), [{
      extension: '.js',
      fileCount: 3,
      totalSize: 9
   }]);
});

test('groups files without extensions under null', () => {
   assert.deepEqual(identifyFileExtensions(createDirectory({
      files: [
         createFile('README', 2),
         createFile('LICENSE', 3)
      ]
   })), [{
      extension: null,
      fileCount: 2,
      totalSize: 5
   }]);
});

test('uses the final extension for hidden and compound filenames', () => {
   assert.deepEqual(identifyFileExtensions(createDirectory({
      files: [
         createFile('.gitignore', 1),
         createFile('.env.local', 2),
         createFile('archive.tar.gz', 3)
      ]
   })), [
      { extension: '.gz', fileCount: 1, totalSize: 3 },
      { extension: '.local', fileCount: 1, totalSize: 2 },
      { extension: null, fileCount: 1, totalSize: 1 }
   ]);
});

test('recursively includes files from nested directories', () => {
   const result = identifyFileExtensions(createDirectory({
      directories: [
         createDirectory({
            path: '/root/nested',
            name: 'nested',
            files: [
               createFile('nested.js', 4, '/root/nested/nested.js')
            ],
            directories: [
               createDirectory({
                  path: '/root/nested/deep',
                  name: 'deep',
                  files: [
                     createFile('deep.txt', 6, '/root/nested/deep/deep.txt')
                  ]
               })
            ]
         })
      ]
   }));

   assert.deepEqual(result, [
      { extension: '.txt', fileCount: 1, totalSize: 6 },
      { extension: '.js', fileCount: 1, totalSize: 4 }
   ]);
});

test('sorts equal-sized named extensions lexically and puts null last', () => {
   assert.deepEqual(identifyFileExtensions(createDirectory({
      files: [
         createFile('README', 5),
         createFile('zeta.json', 5),
         createFile('alpha.js', 5),
         createFile('beta.css', 5)
      ]
   })), [
      { extension: '.css', fileCount: 1, totalSize: 5 },
      { extension: '.js', fileCount: 1, totalSize: 5 },
      { extension: '.json', fileCount: 1, totalSize: 5 },
      { extension: null, fileCount: 1, totalSize: 5 }
   ]);
});

test('does not count directories, skipped entries, or errors as files', () => {
   assert.deepEqual(identifyFileExtensions(createDirectory({
      directories: [
         createDirectory({
            path: '/root/empty',
            name: 'empty'
         })
      ],
      skipped: [{
         path: '/root/link',
         name: 'link',
         type: 'symlink',
         reason: 'Symbolic links are not followed'
      }],
      errors: [{
         path: '/root/missing',
         code: 'ENOENT',
         message: 'Missing'
      }]
   })), []);
});

test('rejects malformed scan results at different nesting levels', () => {
   const malformedResults = [
      null,
      [],
      {},
      createDirectory({ files: [{}] }),
      createDirectory({ directories: [{}] }),
      createDirectory({
         directories: [
            createDirectory({ files: [createFile('bad.js', NaN)] })
         ]
      }),
      createDirectory({
         directories: [
            createDirectory({ directories: null })
         ]
      })
   ];

   for (const scanResult of malformedResults) {
      assert.throws(() => identifyFileExtensions(scanResult), {
         code: 'ERR_INVALID_SCAN_RESULT',
         name: 'TypeError'
      });
   }
});

test('does not mutate the scan result', () => {
   const scanResult = createDirectory({
      files: [createFile('one.js', 2)],
      directories: [
         createDirectory({
            path: '/root/nested',
            name: 'nested',
            files: [createFile('two.txt', 3, '/root/nested/two.txt')]
         })
      ]
   });
   const original = structuredClone(scanResult);

   identifyFileExtensions(scanResult);

   assert.deepEqual(scanResult, original);
});

test('returns newly created group objects', () => {
   const file = createFile('one.js', 2);
   const scanResult = createDirectory({ files: [file] });
   const result = identifyFileExtensions(scanResult);

   file.name = 'changed.txt';
   file.size = 100;

   assert.deepEqual(result, [{
      extension: '.js',
      fileCount: 1,
      totalSize: 2
   }]);
});
