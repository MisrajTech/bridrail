<?php
/**
 * Finds the classes of this extension, whichever side of OpenCart asks for them.
 *
 * @license GPL-3.0-or-later
 */

declare(strict_types=1);

spl_autoload_register(static function (string $name): void {
	foreach (['Bridrail\\OpenCart\\' => '', 'Bridrail\\Shop\\' => 'shop/', 'Bridrail\\' => 'client/'] as $start => $directory) {
		if (str_starts_with($name, $start)) {
			$file = __DIR__ . '/' . $directory . strtr(substr($name, strlen($start)), '\\', '/') . '.php';
			if (is_file($file)) {
				require_once $file;
			}
			return;
		}
	}
});
