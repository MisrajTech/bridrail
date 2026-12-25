<?php
// One query against the test shop's database: php sql.php "SELECT …". The answer is JSON.
$to = json_decode((string) getenv('OC_DB'), true);
$db = new mysqli($to['host'], $to['user'], $to['password'], $to['name'], $to['port']);
$result = $db->query($argv[1]);
echo "\n", json_encode($result === true ? [] : $result->fetch_all(MYSQLI_ASSOC), JSON_UNESCAPED_UNICODE), "\n";
