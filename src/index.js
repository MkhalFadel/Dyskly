#!/usr/bin/env node

const { scanDirectory } = require('./scanner/directoryScanner');
const { scanDuplicateFiles } = require('./scanner/duplicateFileScanner');
const { analyzeDiskUsage } = require('./analyzer/diskAnalyzer');

async function main(args = process.argv.slice(2)) {
   if (args.length === 0 || (args.length === 1 && args[0] === '--help')) {
      printHelp();
      return;
   }

   if (args[0] !== 'scan') {
      reportArgumentError(`Unknown command: ${args[0]}`);
      return;
   }

   if (args[1] === '--help') {
      if (args.length === 2) {
         printScanHelp();
      } else {
         reportArgumentError('Unexpected arguments after scan --help');
      }
      return;
   }

   let directoryPath;
   let pathProvided = false;
   let duplicatesEnabled = false;
   for (const argument of args.slice(1)) {
      if (argument === '--duplicates') {
         if (duplicatesEnabled) {
            reportArgumentError('The --duplicates option may only be specified once');
            return;
         }
         duplicatesEnabled = true;
         continue;
      }

      if (argument.startsWith('-')) {
         reportArgumentError(`Unsupported scan option: ${argument}`);
         return;
      }

      if (pathProvided) {
         reportArgumentError('The scan command accepts only one path');
         return;
      }
      directoryPath = argument;
      pathProvided = true;
   }
   if (!pathProvided) {
      directoryPath = process.cwd();
   }

   try {
      const scanResult = await scanDirectory(directoryPath);
      const duplicateHashResult = duplicatesEnabled
         ? await scanDuplicateFiles(scanResult)
         : undefined;
      const summary = analyzeDiskUsage(
         scanResult,
         duplicatesEnabled ? { duplicateHashResult } : undefined
      );
      printScanResult(scanResult, summary, duplicatesEnabled);

      if (summary.errorCount > 0) {
         process.exitCode = 1;
         console.error(
            `Warning: Scan incomplete; results may be incomplete (${summary.errorCount} error${summary.errorCount === 1 ? '' : 's'}).`
         );
         console.error('Errors:');
         for (const error of collectErrors(scanResult)) {
            const code = error.code ? ` [${error.code}]` : '';
            console.error(`  ${error.path}${code}: ${error.message}`);
         }
      }

      if (summary.duplicateHashErrors > 0) {
         process.exitCode = 1;
         console.error(
            `Warning: Duplicate detection incomplete; results may be incomplete (${summary.duplicateHashErrors} hashing error${summary.duplicateHashErrors === 1 ? '' : 's'}).`
         );
         console.error('Duplicate hashing errors:');
         for (const error of duplicateHashResult.errors) {
            const code = error.code ? ` [${error.code}]` : '';
            console.error(`  ${error.path}${code}: ${error.message}`);
         }
      }
   } catch (error) {
      process.exitCode = 1;
      console.error(`Scan failed: ${error.message}`);
   }
}

function printHelp() {
   console.log([
      'Dyskly - disk analysis and cleanup CLI',
      '',
      'Usage:',
      '  dyskly scan [path]',
      '  dyskly --help',
      '',
      'Run "dyskly scan --help" for scan command details.'
   ].join('\n'));
}

function printScanHelp() {
   console.log([
      'Usage: dyskly scan [path]',
      '',
      'Recursively scans a directory and reports logical disk usage.',
      'If path is omitted, the current working directory is scanned.',
      'Use --duplicates to detect matching files; the flag may appear before or after path.'
   ].join('\n'));
}

function reportArgumentError(message) {
   process.exitCode = 1;
   console.error(`${message}\nRun "dyskly --help" for usage.`);
}

function printScanResult(scanResult, summary, duplicatesEnabled = false) {
   const lines = [
      'Dyskly disk usage summary',
      `Scanned directory: ${scanResult.path}`,
      `Total logical size: ${formatBytes(summary.totalSize)} (${formatExactBytes(summary.totalSize)})`,
      `Files: ${summary.fileCount}`,
      `Directories: ${summary.directoryCount}`,
      `Skipped objects: ${summary.skippedCount}`,
      `Errors: ${summary.errorCount}`
   ];

   if (duplicatesEnabled) {
      lines.push(`Duplicate hashing errors: ${summary.duplicateHashErrors}`);
   }
   lines.push('', 'Largest files:');

   if (summary.largestFiles.length === 0) {
      lines.push('  None (no regular files found).');
   } else {
      summary.largestFiles.forEach((file, index) => {
         lines.push(
            `  ${index + 1}. ${file.name}`,
            `     Path: ${file.path}`,
            `     Size: ${formatBytes(file.size)} (${formatExactBytes(file.size)})`
         );
      });
   }

   lines.push('', 'Largest Directories:');
   if (summary.largestDirectories.length === 0) {
      lines.push('  None (no subdirectories found).');
   } else {
      summary.largestDirectories.forEach((directory, index) => {
         lines.push(
            `  ${index + 1}. ${directory.name}`,
            `     Path: ${directory.path}`,
            `     Size: ${formatBytes(directory.size)} (${formatExactBytes(directory.size)})`
         );
      });
   }

   lines.push('', 'File Extensions:');
   if (summary.fileExtensions.length === 0) {
      lines.push('  None (no files found).');
   } else {
      summary.fileExtensions.forEach((group, index) => {
         const extension = group.extension === null ? 'No extension' : group.extension;
         lines.push(
            `  ${index + 1}. ${extension}`,
            `     Files: ${group.fileCount}`,
            `     Total size: ${formatBytes(group.totalSize)} (${formatExactBytes(group.totalSize)})`
         );
      });
   }

   lines.push('', 'Old Files:');
   if (summary.oldFiles.length === 0) {
      lines.push('  None (no old files found).');
   } else {
      summary.oldFiles.forEach((file, index) => {
         lines.push(
            `  ${index + 1}. ${file.name}`,
            `     Path: ${file.path}`,
            `     Size: ${formatBytes(file.size)} (${formatExactBytes(file.size)})`,
            `     Modified: ${file.modifiedAt}`,
            `     Age: ${formatAge(file.ageInDays)} days`
         );
      });
   }

   lines.push('', 'Empty Directories:');
   if (summary.emptyDirectories.length === 0) {
      lines.push('  None (no empty directories found).');
   } else {
      summary.emptyDirectories.forEach((directory, index) => {
         lines.push(
            `  ${index + 1}. ${directory.name}`,
            `     Path: ${directory.path}`
         );
      });
   }

   if (duplicatesEnabled) {
      const largeFileRecommendations = summary.recommendations.filter(
         recommendation => recommendation.type === 'large-file'
      );
      const duplicateRecommendations = summary.recommendations.filter(
         recommendation => recommendation.type === 'duplicate-file'
      );

      lines.push('', 'Recommendations:');
      if (largeFileRecommendations.length === 0) {
         lines.push('  Large files to review: None.');
      } else {
         lines.push('  Large files to review:');
         largeFileRecommendations.forEach(recommendation => {
            lines.push(
               `    ${recommendation.name}`,
               `      Path: ${recommendation.path}`,
               `      Size: ${formatBytes(recommendation.size)} (${formatExactBytes(recommendation.size)})`
            );
         });
      }

      if (duplicateRecommendations.length === 0) {
         lines.push('  Duplicate files: None found.');
      } else {
         lines.push('  Duplicate files:');
         duplicateRecommendations.forEach((recommendation, index) => {
            lines.push(
               `    Group ${index + 1}: ${recommendation.files.length} matching files`,
               `      Size: ${formatBytes(recommendation.size)} (${formatExactBytes(recommendation.size)})`,
               `      ${recommendation.reason}`,
               '      Paths:'
            );
            for (const file of recommendation.files) {
               lines.push(`        ${file.path}`);
            }
         });
      }
   }

   console.log(lines.join('\n'));
}

function formatBytes(bytes) {
   if (bytes < 1024) {
      return `${bytes} B`;
   }

   const units = ['KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB'];
   let size = bytes;
   let unitIndex = -1;

   do {
      size /= 1024;
      unitIndex += 1;
   } while (size >= 1024 && unitIndex < units.length - 1);

   return `${size.toFixed(2)} ${units[unitIndex]}`;
}

function formatExactBytes(bytes) {
   return `${bytes} byte${bytes === 1 ? '' : 's'}`;
}

function formatAge(ageInDays) {
   if (Number.isInteger(ageInDays)) {
      return String(ageInDays);
   }
   return ageInDays.toFixed(2).replace(/\.?0+$/, '');
}

function collectErrors(directory) {
   const errors = [...directory.errors];
   for (const childDirectory of directory.directories) {
      errors.push(...collectErrors(childDirectory));
   }
   return errors;
}

if (require.main === module) {
   main();
}

module.exports = { main };
