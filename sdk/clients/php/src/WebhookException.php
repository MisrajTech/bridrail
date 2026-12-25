<?php

declare(strict_types=1);

namespace Bridrail;

/** The webhook is not genuine. Answer 401 and ignore its content. */
final class WebhookException extends \RuntimeException
{
}
