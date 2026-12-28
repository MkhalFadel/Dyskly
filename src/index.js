#!/usr/bin/env node

const { scanDirectory } = require('./scanner/directoryScanner');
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

   if (args.length > 2) {
      reportArgumentError('The scan command accepts only one path');
      return;
   }

   const directoryPath = args.length === 2 ? args[1] : process.cwd();
   if (directoryPath.startsWith('-')) {
      reportArgumentError(`Unsupported scan option: ${directoryPath}`);
      return;
   }

   try {
      const scanResult = await scanDirectory(directoryPath);
      const summary = analyzeDiskUsage(scanResult);
      printScanResult(scanResult, summary);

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
      'If path is omitted, the current working directory is scanned.'
   ].join('\n'));
}

function reportArgumentError(message) {
   process.exitCode = 1;
   console.error(`${message}\nRun "dyskly --help" for usage.`);
}

function printScanResult(scanResult, summary) {
   const lines = [
      'Dyskly disk usage summary',
      `Scanned directory: ${scanResult.path}`,
      `Total logical size: ${formatBytes(summary.totalSize)} (${formatExactBytes(summary.totalSize)})`,
      `Files: ${summary.fileCount}`,
      `Directories: ${summary.directoryCount}`,
      `Skipped objects: ${summary.skippedCount}`,
      `Errors: ${summary.errorCount}`,
      '',
      'Largest files:'
   ];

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
