#!/bin/sh
# The file a merchant uploads under Extensions > Installer: sh opencart/build.sh bridrail.ocmod.zip
set -e
out=$(realpath -m "${1:-bridrail.ocmod.zip}")
rm -f "$out"
cd "$(dirname "$0")/bridrail"
php -r '
$zip = new ZipArchive();
$zip->open($argv[1], ZipArchive::CREATE);
foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator(".", FilesystemIterator::SKIP_DOTS)) as $file) {
    $zip->addFile($file->getPathname(), substr($file->getPathname(), 2));
}
$zip->close();
' "$out"
