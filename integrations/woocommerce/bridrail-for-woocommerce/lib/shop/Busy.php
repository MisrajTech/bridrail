<?php

declare(strict_types=1);

namespace Bridrail\Shop;

/** Another request is working on this order. Nothing was done; try again in a moment. */
final class Busy extends \RuntimeException
{
}
