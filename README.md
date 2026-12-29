# Dyskly

Dyskly is a read-only disk analysis CLI for Linux. It helps users understand
what is consuming disk space and identify large or duplicate files for manual
review. Dyskly does not automatically delete files.

**Status: Under development.** Dyskly is not yet a complete disk analysis or
cleanup tool.

## Installation

Requires Node.js 20 or later.

```sh
npm install --global @mkhalfadel/dyskly
```

## Usage

```sh
dyskly scan
dyskly scan /path/to/directory
dyskly scan --duplicates
dyskly scan /path/to/directory --duplicates
dyskly scan --duplicates /path/to/directory
```

When no path is supplied, Dyskly scans the current working directory. Duplicate
detection is opt-in; the `--duplicates` flag may appear before or after the
path. For help, run:

```sh
dyskly --help
dyskly scan --help
```

## Scan report

A scan reports the directory, total logical size, file and directory counts,
skipped objects, scanning errors, and the five largest files. The report also
includes a separate "Largest Directories" section containing up to five
non-root directories, with each directory name, path, and logical size.

Directory sizes are the sum of logical file sizes contained within each
directory, including nested directories. The scanned root directory itself is
excluded. This section is informational analysis to help users understand disk
usage; it does not identify directories as deletion recommendations.

For example:

```text
Largest Directories:
  1. cache
     Path: /path/to/cache
     Size: 12.34 MiB (12944922 bytes)
```

The report also includes a separate "Empty Directories" section. A directory is
listed only when it contains no regular files, no child directories, no skipped
entries, and no scan errors. The scanned root directory itself is excluded, and
a parent containing an empty child is not reported as empty; only genuinely
empty leaf directories are listed. Results are sorted by path and display each
directory's name and path.

For example:

```text
Empty Directories:
  1. cache
     Path: /path/to/cache
```

Empty-directory results are informational only. An empty directory is not
necessarily safe to delete, and Dyskly does not delete it automatically.

The report also includes a separate "File Extensions" section. Regular files
are grouped by their final extension, using `path.extname()` semantics.
Extensions are normalized to lowercase, so `.JS` and `.js` belong to the same
group. Files without an extension are shown as "No extension."

Hidden-file handling uses the final extension as well: `.gitignore` is treated
as extensionless, while `.env.local` is grouped under `.local`. Files from
nested directories are included.

Each group displays the extension, file count, and total logical size in both
human-readable and exact-byte formats. Groups are sorted by total size from
largest to smallest. When sizes tie, named extensions are sorted alphabetically
and the "No extension" group is placed last.

For example:

```text
File Extensions:
  1. .json
     Files: 2
     Total size: 12.34 MiB (12944922 bytes)
```

File-extension analysis is informational only. Dyskly identifies extensions
from filenames; it does not inspect file contents or automatically delete files.

The report also includes an "Old Files" section. By default, regular files
not modified for at least 90 days are reported; exactly 90 days old qualifies.
Nested files are included, and results are ordered oldest first. Files with
future modification timestamps are excluded.

Each entry displays the file name, full path, logical size in human-readable
and exact-byte formats, last modification timestamp, and age in days. For
example:

```text
Old Files:
  1. archive.log
     Path: /path/to/archive.log
     Size: 1.50 KiB (1536 bytes)
     Modified: 2025-09-01T12:00:00.000Z
     Age: 120 days
```

Old-file detection is informational only. An old file is not necessarily safe
to delete, and Dyskly does not delete files automatically.

Programmatic analyzer callers can configure the threshold in days:

```js
analyzeDiskUsage(scanResult, { oldFileThreshold: 30 });
```

The default threshold is 90 days. This option changes the analyzer API only;
there is no corresponding CLI flag.

Files at least 100 MiB are listed as recommendations for review; size alone
does not determine whether a file is needed.

With `--duplicates`, Dyskly also reports groups of files with matching sizes
and SHA-256 content hashes, including each group's size, matching-file count,
and paths. It hashes only files whose recorded size is shared by at least one
other scanned file. Duplicate groups are recommendations for manual review,
not deletion instructions.

Directory scanning errors and duplicate hashing errors are reported separately.
If either operation is incomplete, Dyskly reports the errors and exits with a
nonzero status.

## Limitations

- Reported file sizes are logical sizes, not allocated disk space.
- Hard links can appear as duplicate paths while sharing the same underlying
  storage; duplicate detection does not calculate recoverable space.
- Safe duplicate hashing currently relies on Linux `/proc/self/fd` directory
  traversal. If this mechanism is unavailable, hashing fails safely rather
  than falling back to less-protected path traversal.
- Dyskly does not automatically delete files. Cleanup operations and other
  cleanup recommendations are not implemented.

## Project

GitHub repository: [MkhalFadel/Dyskly](https://github.com/MkhalFadel/Dyskly)

## License

Dyskly is licensed under the [MIT License](./LICENSE).
