/*****************************************************************************/
/* Post Page Enhancements (TOC, footnotes, table wrap, Utterances)            */
/*****************************************************************************/

(function() {
  var content = document.getElementById('post-content');
  var tocWrapper = document.getElementById('toc-wrapper');
  var tocList = document.getElementById('toc-list');
  var tocInline = document.getElementById('toc-inline');
  var tocInlineList = document.getElementById('toc-inline-list');

  // 1. Wrap markdown tables for horizontal scrolling on narrow screens
  if (content) {
    content.querySelectorAll('table').forEach(function(table) {
      if (table.closest('.table-scroll')) return;
      var wrap = document.createElement('div');
      wrap.className = 'table-scroll';
      table.parentNode.insertBefore(wrap, table);
      wrap.appendChild(table);
    });

    // 1b. Lazy-load and asynchronously decode post images
    content.querySelectorAll('img').forEach(function(img) {
      if (!img.hasAttribute('loading')) img.setAttribute('loading', 'lazy');
      img.setAttribute('decoding', 'async');
    });
  }

  // 2. Generate Margin & Inline Table of Contents + Subtle Heading Permalinks
  if (content) {
    var headings = Array.prototype.slice.call(content.querySelectorAll('h2, h3'));
    var hasH2 = headings.some(function(h) { return h.tagName === 'H2'; });

    headings.forEach(function(heading, idx) {
      if (!heading.id) {
        heading.id = 'section-' + idx;
      }
      var rawTitle = heading.textContent.replace(/^#+\s*/, '').trim();

      if (!heading.querySelector('.heading-anchor')) {
        var anchor = document.createElement('a');
        anchor.className = 'heading-anchor';
        anchor.href = '#' + heading.id;
        anchor.setAttribute('aria-label', 'Copy link to ' + rawTitle);
        anchor.setAttribute('title', 'Copy section link');
        anchor.textContent = '#';
        var copyResetTimer = null;
        anchor.addEventListener('click', function(ev) {
          ev.preventDefault();
          var targetUrl = window.location.origin + window.location.pathname + '#' + heading.id;
          if (window.history && window.history.replaceState) {
            window.history.replaceState(null, '', '#' + heading.id);
          }
          var writePromise = (navigator.clipboard && navigator.clipboard.writeText)
            ? navigator.clipboard.writeText(targetUrl)
            : Promise.reject();
          writePromise.catch(function() {
            var ta = document.createElement('textarea');
            ta.value = targetUrl;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            try { document.execCommand('copy'); } catch (e) {}
            document.body.removeChild(ta);
          }).then(function() {
            anchor.textContent = '\u2713';
            anchor.classList.add('is-copied');
            anchor.setAttribute('title', 'Link copied');
            if (copyResetTimer) clearTimeout(copyResetTimer);
            copyResetTimer = setTimeout(function() {
              anchor.textContent = '#';
              anchor.classList.remove('is-copied');
              anchor.setAttribute('title', 'Copy section link');
            }, 1600);
          });
        });
        heading.appendChild(anchor);
      }

      if (headings.length >= 2) {
        var levelClass = (heading.tagName === 'H3' && hasH2) ? 'h3' : 'h2';

        function createTocItem(closeInline) {
          var li = document.createElement('li');
          li.className = 'toc-item ' + levelClass;

          var a = document.createElement('a');
          a.href = '#' + heading.id;
          a.textContent = rawTitle;

          a.addEventListener('click', function(e) {
            e.preventDefault();
            var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            heading.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
            history.pushState(null, '', '#' + heading.id);
            if (closeInline && tocInline) {
              tocInline.removeAttribute('open');
            }
          });

          li.appendChild(a);
          return li;
        }

        if (tocList) tocList.appendChild(createTocItem(false));
        if (tocInlineList) tocInlineList.appendChild(createTocItem(true));
      }
    });

    if (headings.length >= 2) {
      if (tocWrapper) tocWrapper.hidden = false;
      if (tocInline) tocInline.hidden = false;

      var tocLinks = tocList ? Array.prototype.slice.call(tocList.querySelectorAll('a')) : [];

      function setActiveHeading(id) {
        tocLinks.forEach(function(link) {
          var isMatch = link.getAttribute('href') === '#' + id;
          link.classList.toggle('active', isMatch);
          if (isMatch) {
            link.setAttribute('aria-current', 'location');
          } else {
            link.removeAttribute('aria-current');
          }
        });
      }

      if (headings[0]) {
        setActiveHeading(headings[0].id);
      }

      var ticking = false;
      function updateActiveToc() {
        ticking = false;
        var scrollY = window.scrollY;
        var nearBottom = window.innerHeight + scrollY >= document.documentElement.scrollHeight - 40;
        if (nearBottom) {
          setActiveHeading(headings[headings.length - 1].id);
          return;
        }

        var currentId = headings[0].id;
        for (var i = 0; i < headings.length; i++) {
          var rect = headings[i].getBoundingClientRect();
          if (rect.top <= 112) {
            currentId = headings[i].id;
          } else {
            break;
          }
        }
        setActiveHeading(currentId);
      }

      window.addEventListener('scroll', function() {
        if (!ticking) {
          ticking = true;
          requestAnimationFrame(updateActiveToc);
        }
      }, { passive: true });
    }
  }

  // 3. Inline Footnotes Popover (preserves inline markup, viewport-safe, Esc/outside dismiss)
  function closeAllPopovers() {
    document.querySelectorAll('.footnote-popover').forEach(function(p) {
      p.remove();
    });
  }

  var footnotes = document.querySelectorAll('a.footnote, a[href^="#fn:"], sup[id^="fnref"] a');
  footnotes.forEach(function(fnLink) {
    fnLink.addEventListener('click', function(e) {
      var href = this.getAttribute('href');
      if (!href || href.charAt(0) !== '#') return;

      var targetId = href.slice(1);
      var targetFn = document.getElementById(targetId);
      if (!targetFn) return;

      e.preventDefault();
      e.stopPropagation();

      var existing = this.parentNode.querySelector('.footnote-popover');
      if (existing) {
        existing.remove();
        return;
      }

      closeAllPopovers();

      var popover = document.createElement('div');
      popover.className = 'footnote-popover';
      popover.setAttribute('role', 'dialog');

      var clone = targetFn.cloneNode(true);
      clone.querySelectorAll('a.reversefootnote, a[href^="#fnref"]').forEach(function(el) {
        el.remove();
      });

      var body = document.createElement('div');
      body.className = 'footnote-popover-body';
      while (clone.firstChild) {
        body.appendChild(clone.firstChild);
      }

      var closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'footnote-close-btn';
      closeBtn.setAttribute('aria-label', 'Close footnote');
      closeBtn.innerHTML = '&times;';
      closeBtn.addEventListener('click', function(ev) {
        ev.stopPropagation();
        popover.remove();
      });

      popover.appendChild(body);
      popover.appendChild(closeBtn);

      this.parentNode.style.position = 'relative';
      this.parentNode.appendChild(popover);

      // Clamp horizontally inside viewport
      var popRect = popover.getBoundingClientRect();
      var margin = 16;
      if (popRect.right > window.innerWidth - margin) {
        var shiftLeft = popRect.right - (window.innerWidth - margin);
        popover.style.left = (-shiftLeft) + 'px';
      }
      var updatedRect = popover.getBoundingClientRect();
      if (updatedRect.left < margin) {
        popover.style.left = (parseFloat(popover.style.left || '0') + (margin - updatedRect.left)) + 'px';
      }
    });
  });

  document.addEventListener('click', function(e) {
    if (!e.target.closest('.footnote-popover')) {
      closeAllPopovers();
    }
  });

  document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape') {
      closeAllPopovers();
    }
  });

  // 4. Native Dialog Image Lightbox for Article Diagrams & Screenshots
  if (content) {
    var zoomImages = Array.prototype.slice.call(content.querySelectorAll('img')).filter(function(img) {
      return !img.closest('a') && !img.classList.contains('no-lightbox');
    });

    if (zoomImages.length) {
      var lightbox = null;
      var lbImg = null;
      var lbCaption = null;

      function ensureLightbox() {
        if (lightbox) return lightbox;
        lightbox = document.createElement('dialog');
        lightbox.className = 'lightbox-dialog';
        lightbox.setAttribute('aria-label', 'Image preview');

        var closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'lightbox-close';
        closeBtn.setAttribute('aria-label', 'Close image preview');
        closeBtn.innerHTML = '&times;';
        closeBtn.addEventListener('click', function() { lightbox.close(); });

        lbImg = document.createElement('img');
        lbImg.className = 'lightbox-img';
        lbImg.addEventListener('click', function() { lightbox.close(); });

        lbCaption = document.createElement('p');
        lbCaption.className = 'lightbox-caption';

        lightbox.appendChild(closeBtn);
        lightbox.appendChild(lbImg);
        lightbox.appendChild(lbCaption);

        lightbox.addEventListener('click', function(ev) {
          if (ev.target === lightbox) {
            lightbox.close();
          }
        });

        document.body.appendChild(lightbox);
        return lightbox;
      }

      function openLightbox(img) {
        var dlg = ensureLightbox();
        if (typeof dlg.showModal !== 'function') return;
        lbImg.src = img.currentSrc || img.src;
        lbImg.alt = img.alt || '';
        var figure = img.closest('figure');
        var figcaption = figure ? figure.querySelector('figcaption') : null;
        var captionText = (figcaption ? figcaption.textContent : img.alt || '').trim();
        lbCaption.textContent = captionText;
        lbCaption.hidden = !captionText;
        dlg.showModal();
      }

      zoomImages.forEach(function(img) {
        img.classList.add('is-zoomable');
        img.setAttribute('tabindex', '0');
        img.setAttribute('role', 'button');
        img.setAttribute('aria-label', img.alt ? 'Zoom image: ' + img.alt : 'Zoom image');
        img.addEventListener('click', function() { openLightbox(img); });
        img.addEventListener('keydown', function(ev) {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            openLightbox(img);
          }
        });
      });
    }
  }

  // 5. Theme-synced Utterances Comments Loader
  var utterancesContainer = document.getElementById('utterances-container');
  if (utterancesContainer) {
    var activeTheme = document.documentElement.getAttribute('data-theme') === 'dark'
      ? 'github-dark'
      : 'github-light';
    var script = document.createElement('script');
    script.src = 'https://utteranc.es/client.js';
    script.setAttribute('repo', '42devops/42devops.github.io');
    script.setAttribute('issue-term', 'pathname');
    script.setAttribute('label', 'comment');
    script.setAttribute('theme', activeTheme);
    script.setAttribute('crossorigin', 'anonymous');
    script.async = true;
    utterancesContainer.appendChild(script);
  }
})();
