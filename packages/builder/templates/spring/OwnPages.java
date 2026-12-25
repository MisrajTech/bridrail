package shop;

import java.net.URI;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Stands in for a CSRF token: these routes only take JSON, which a page of someone else's cannot send here, and a browser says where
 * a request comes from.
 */
@Component
class OwnPages {
    private final String origin;

    OwnPages(@Value("${shop.url}") String base) {
        URI uri = URI.create(base);
        this.origin = uri.getScheme() + "://" + uri.getAuthority();
    }

    /** Programs send no origin. */
    boolean include(String from) {
        return from == null || from.equals(origin);
    }
}
