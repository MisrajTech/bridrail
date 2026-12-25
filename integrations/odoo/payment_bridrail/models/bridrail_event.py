from odoo import api, fields, models


class BridrailEvent(models.Model):
    """The webhooks that have been handled, so that each is handled once."""

    _name = "bridrail.event"
    _description = "Bridrail webhook"
    _order = "id desc"

    provider_id = fields.Many2one("payment.provider", required=True, ondelete="cascade", index=True)
    event_id = fields.Char(required=True)
    # A refund that this database did not know when the webhook arrived. It may be one of ours that is still being
    # written, so it is only taken for somebody else's after a while.
    refund = fields.Json()

    _once = models.Constraint("UNIQUE(provider_id, event_id)", "This webhook was handled before.")

    @api.autovacuum
    def _gc_old_events(self):
        limit = fields.Datetime.subtract(fields.Datetime.now(), days=30)
        self.search([("create_date", "<", limit)], limit=10000).unlink()
