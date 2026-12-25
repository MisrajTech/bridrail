from django.core.management.base import BaseCommand


class Command(BaseCommand):
    # @if jobs-command
    help = "Ships paid orders and settles open ones. Have a scheduler run it every minute."
    # @else
    help = "Makes one order to try the checkout with, and prints its address."
    # @end

    def handle(self, *args: object, **options: object) -> None:
        # @if jobs-command
        from shop import jobs

        jobs.run()
        # @else
        from shop import demo_order  # noqa: F401

        # @end
