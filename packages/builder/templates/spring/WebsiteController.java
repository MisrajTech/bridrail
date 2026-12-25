package shop;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/** Every order and every staff page is the same HTML file, whose script reads the address. */
@Controller
class WebsiteController {
    @GetMapping({"/orders/{id}", "/staff/{page}"})
    String page() {
        return "forward:/index.html";
    }
}
