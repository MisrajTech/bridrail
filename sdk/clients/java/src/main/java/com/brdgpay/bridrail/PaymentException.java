package com.brdgpay.bridrail;

import java.util.Map;

/** What went wrong, and what to do now. */
public final class PaymentException extends RuntimeException {
    private static final long serialVersionUID = 1L;

    private final int status;
    private final String code;
    private final String outcome;
    private final boolean retryable;
    private final String nextStep;
    private final String approvalRequest;
    private final transient Map<String, Object> details;

    PaymentException(int status, Map<String, Object> details, Throwable cause) {
        super(text(details, "message", "Unknown error"), cause);
        this.status = status;
        this.details = details;
        this.code = text(details, "code", "unknown_error");
        this.outcome = text(details, "outcome", status >= 400 && status < 500 ? "not_processed" : "unknown");
        this.retryable = Boolean.TRUE.equals(details.get("retryable"));
        this.nextStep = text(details, "nextStep", null);
        this.approvalRequest = text(details, "approvalRequest", null);
    }

    /** HTTP status, or 0 when there was no answer. */
    public int status() { return status; }

    public String code() { return code; }

    /** The money may have moved. Do not pay again; look first. */
    public boolean outcomeIsUnknown() { return !"not_processed".equals(outcome); }

    /** Sending the same request again cannot charge twice and might work. */
    public boolean retryable() { return retryable; }

    public String nextStep() { return nextStep; }

    public String approvalRequest() { return approvalRequest; }

    /** Everything the gateway said. Not serialized. */
    public Map<String, Object> details() { return details; }

    private static String text(Map<String, Object> details, String name, String fallback) {
        return details.get(name) instanceof String value ? value : fallback;
    }
}
