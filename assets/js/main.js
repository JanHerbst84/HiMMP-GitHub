/**
 * HiMMP - Heaviness in Metal Music Production
 * Main JavaScript File
 */

document.addEventListener('DOMContentLoaded', function() {
    // Mobile Navigation Toggle
    setupMobileNavigation();
    
    // Smooth scrolling for anchor links
    setupSmoothScrolling();
    
    // Initialize any interactive components
    setupInteractiveComponents();
    
    // Optimize images for mobile devices
    optimizeImagesForMobile();
});

/**
 * Sets up the mobile navigation menu toggle functionality
 */
function setupMobileNavigation() {
    const menuToggle = document.querySelector('.menu-toggle');
    const navLinks = document.querySelector('.nav-links');
    
    if (menuToggle && navLinks) {
        function setMenuOpen(open) {
            navLinks.classList.toggle('active', open);
            menuToggle.classList.toggle('active', open);
            menuToggle.setAttribute('aria-expanded', String(open));
        }

        menuToggle.addEventListener('click', function() {
            setMenuOpen(!navLinks.classList.contains('active'));
        });

        document.addEventListener('click', function(event) {
            const isClickInsideNav = navLinks.contains(event.target);
            const isClickOnMenuToggle = menuToggle.contains(event.target);

            if (!isClickInsideNav && !isClickOnMenuToggle && navLinks.classList.contains('active')) {
                setMenuOpen(false);
            }
        });

        document.addEventListener('keydown', function(event) {
            if (event.key === 'Escape' && !event.defaultPrevented && navLinks.classList.contains('active')
                    && menuToggle.getClientRects().length) {
                const active = document.activeElement;
                setMenuOpen(false);
                if (active === document.body || navLinks.contains(active) || active === menuToggle) {
                    menuToggle.focus();
                }
            }
        });
    }
}

/**
 * Sets up in-page anchor navigation (including the skip link): scrolls the
 * target below the sticky header, moves keyboard focus to it, honours
 * prefers-reduced-motion, and records the hash without duplicating history
 * entries.
 */
function setupSmoothScrolling() {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    document.querySelectorAll('a[href^="#"]').forEach(anchor => {
        anchor.addEventListener('click', function (e) {
            const hash = this.getAttribute('href');
            if (hash === '#') return;

            let id = hash.slice(1);
            try {
                id = decodeURIComponent(id);
            } catch (error) {
                // keep the raw fragment
            }
            const targetElement = document.getElementById(id);
            if (!targetElement) return;

            e.preventDefault();

            // Offset by the sticky header so the target is not hidden under it.
            const header = document.querySelector('.site-header');
            const headerHeight = header ? header.offsetHeight : 0;
            const targetPosition = targetElement.getBoundingClientRect().top + window.pageYOffset - headerHeight;

            window.scrollTo({
                top: targetPosition,
                behavior: reducedMotion.matches ? 'auto' : 'smooth'
            });

            // Move keyboard focus too, or the next Tab starts from the link.
            if (!targetElement.matches('a[href], button, input, select, textarea, [tabindex]')) {
                targetElement.setAttribute('tabindex', '-1');
            }
            targetElement.focus({ preventScroll: true });

            if (window.location.hash === hash) {
                history.replaceState(null, '', hash);
            } else {
                history.pushState(null, '', hash);
            }
        });
    });
}

/**
 * Sets up interactive components like tabs, accordions, etc.
 */
function setupInteractiveComponents() {
    // Setup accordions if present
    setupAccordions();
    
    // Setup tabs if present
    setupTabs();
    
    // Setup image lightbox/gallery if present
    setupImageGallery();
}

/**
 * Sets up accordion functionality
 */
function setupAccordions() {
    const accordions = document.querySelectorAll('.accordion');
    
    accordions.forEach(accordion => {
        const headers = accordion.querySelectorAll('.accordion-header');
        
        headers.forEach(header => {
            header.addEventListener('click', function() {
                // Get the associated content panel
                const content = this.nextElementSibling;
                
                // Toggle active state
                this.classList.toggle('active');
                
                // Toggle content visibility
                if (content.style.maxHeight) {
                    content.style.maxHeight = null;
                    this.setAttribute('aria-expanded', 'false');
                } else {
                    content.style.maxHeight = content.scrollHeight + 'px';
                    this.setAttribute('aria-expanded', 'true');
                }
            });
        });
    });
}

/**
 * Sets up tab functionality
 */
function setupTabs() {
    const tabContainers = document.querySelectorAll('.tabs');
    
    tabContainers.forEach(container => {
        const tabButtons = container.querySelectorAll('.tab-button');
        const tabPanels = container.querySelectorAll('.tab-panel');
        
        tabButtons.forEach((button, index) => {
            button.addEventListener('click', function() {
                // Deactivate all tab buttons and panels
                tabButtons.forEach(btn => {
                    btn.classList.remove('active');
                    btn.setAttribute('aria-selected', 'false');
                });
                
                tabPanels.forEach(panel => {
                    panel.classList.remove('active');
                    panel.setAttribute('hidden', 'true');
                });
                
                // Activate the clicked tab button and corresponding panel
                this.classList.add('active');
                this.setAttribute('aria-selected', 'true');
                
                const panel = tabPanels[index];
                if (panel) {
                    panel.classList.add('active');
                    panel.removeAttribute('hidden');
                }
            });
        });
    });
}

/**
 * Sets up image gallery/lightbox functionality
 */
function setupImageGallery() {
    const galleryImages = document.querySelectorAll('.gallery-image');

    galleryImages.forEach(image => {
        image.addEventListener('click', function() {
            const src = this.getAttribute('src');
            const alt = this.getAttribute('alt');

            // Create lightbox elements
            const lightbox = document.createElement('div');
            lightbox.classList.add('lightbox');

            const lightboxContent = document.createElement('div');
            lightboxContent.classList.add('lightbox-content');

            const lightboxImage = document.createElement('img');
            lightboxImage.src = src;
            lightboxImage.alt = alt;

            const closeButton = document.createElement('button');
            closeButton.classList.add('lightbox-close');
            closeButton.innerHTML = '&times;';
            closeButton.setAttribute('aria-label', 'Close lightbox');

            // Assemble and append to body
            lightboxContent.appendChild(lightboxImage);
            lightboxContent.appendChild(closeButton);
            lightbox.appendChild(lightboxContent);
            document.body.appendChild(lightbox);

            // Prevent body scrolling when lightbox is open
            document.body.style.overflow = 'hidden';

            // Close lightbox functionality
            const closeLightbox = () => {
                // Remove event listeners before removing element
                closeButton.removeEventListener('click', closeLightbox);
                lightbox.removeEventListener('click', lightboxClickHandler);
                document.removeEventListener('keydown', escapeKeyHandler);

                // Clean up DOM
                if (document.body.contains(lightbox)) {
                    document.body.removeChild(lightbox);
                }
                document.body.style.overflow = '';
            };

            // Define event handlers
            const lightboxClickHandler = (e) => {
                if (e.target === lightbox) {
                    closeLightbox();
                }
            };

            const escapeKeyHandler = (e) => {
                if (e.key === 'Escape') {
                    closeLightbox();
                }
            };

            // Attach event listeners
            closeButton.addEventListener('click', closeLightbox);
            lightbox.addEventListener('click', lightboxClickHandler);
            document.addEventListener('keydown', escapeKeyHandler);
        });
    });
}

/**
 * Detects if the user is on a mobile device
 */
function isMobileDevice() {
    return (window.innerWidth <= 767);
}

/**
 * Utility function to throttle function calls
 */
function throttle(func, limit) {
    let inThrottle;
    return function() {
        const args = arguments;
        const context = this;
        if (!inThrottle) {
            func.apply(context, args);
            inThrottle = true;
            setTimeout(() => inThrottle = false, limit);
        }
    };
}

/**
 * Optimizes images for mobile devices and adds fallback handling
 * Ensures proper loading and display of images on all devices
 */
function optimizeImagesForMobile() {
    // Target all content images that might have issues
    const contentImages = document.querySelectorAll('.team-photo, .partner-logo, .team-member img, .producer img, .artist img, .university-logo, .footer-logo');

    contentImages.forEach(img => {
        // Add loading="lazy" attribute if not already present
        if (!img.hasAttribute('loading')) {
            img.setAttribute('loading', 'lazy');
        }

        // Add decoding="async" for better performance
        if (!img.hasAttribute('decoding')) {
            img.setAttribute('decoding', 'async');
        }

        // Add error handling to detect failed loads
        img.onerror = function() {
            // Set a background color to show something is there
            this.style.backgroundColor = '#f0f0f0';

            // Add a data attribute to track failed images
            this.setAttribute('data-load-failed', 'true');
        };

        // Add load success handler
        img.onload = function() {
            // Remove any error indicators
            this.removeAttribute('data-load-failed');
        };
    });
}

/**
 * Adds sticky header shadow on scroll for visual feedback
 */
function initStickyHeaderEffect() {
    const header = document.querySelector('.site-header');
    if (!header) return;

    window.addEventListener('scroll', () => {
        const scrollTop = window.pageYOffset || document.documentElement.scrollTop;

        if (scrollTop > 50) {
            header.classList.add('scrolled');
        } else {
            header.classList.remove('scrolled');
        }
    }, { passive: true });
}

// Initialize sticky header effect on page load
initStickyHeaderEffect();
