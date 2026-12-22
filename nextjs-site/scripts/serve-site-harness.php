<?php
// Serve the single PHP read used on page load alongside the static export.
if (parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) !== '/get-csrf-token.php') {
    return false;
}
if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    header('Allow: GET');
    http_response_code(405);
    return true;
}

$state = dirname(__DIR__) . '/.migration/harness-php';
if (!is_dir($state) && !mkdir($state, 0700, true) && !is_dir($state)) {
    throw new RuntimeException('Could not create local harness state.');
}
session_save_path($state);
define('SUBMISSIONS_DIR', $state . '/submissions');
require dirname(__DIR__, 2) . '/get-csrf-token.php';
