document.addEventListener('DOMContentLoaded', function() {
  var page = document.getElementById('bookmarks-page');
  if (!page) return;

  var toolbar = document.getElementById('bm-toolbar');
  var searchBox = document.getElementById('bm-search');
  var input = document.getElementById('bm-search-input');
  var clearBtn = document.getElementById('bm-search-clear');
  var resultEl = document.getElementById('bm-result');
  var emptyEl = document.getElementById('bm-empty');
  var emptyReset = document.getElementById('bm-empty-reset');
  var groupsEl = document.getElementById('bm-groups');
  var catButtons = Array.prototype.slice.call(page.querySelectorAll('.bm-cat'));
  var total = page.querySelectorAll('.bm-item').length;

  // Cache the DOM so filtering stays cheap while typing.
  var groups = Array.prototype.slice.call(page.querySelectorAll('.bm-group')).map(function(groupEl) {
    var cat = groupEl.getAttribute('data-cat');
    var countEl = groupEl.querySelector('.bm-group-count');
    var sections = Array.prototype.slice.call(groupEl.querySelectorAll('.bm-section')).map(function(sectionEl) {
      var countElInner = sectionEl.querySelector('.bm-section-count');
      var items = Array.prototype.slice.call(sectionEl.querySelectorAll('.bm-item')).map(function(itemEl) {
        return { el: itemEl, hay: (itemEl.getAttribute('data-hay') || '').toLowerCase() };
      });
      return { el: sectionEl, countEl: countElInner, items: items };
    });
    return { el: groupEl, cat: cat, countEl: countEl, sections: sections };
  });

  var catCountEls = {};
  catButtons.forEach(function(btn) {
    catCountEls[btn.getAttribute('data-cat')] = btn.querySelector('.bm-cat-count');
  });

  var state = { q: '', cat: 'all' };

  function readUrlState() {
    if (!window.URLSearchParams) return;
    var params = new URLSearchParams(window.location.search);
    var q = params.get('q');
    var cat = params.get('cat');
    if (q) {
      state.q = q;
      if (input) input.value = q;
    }
    if (cat && catCountEls.hasOwnProperty(cat)) {
      state.cat = cat;
    }
  }

  function syncUrl() {
    if (!window.history || !window.history.replaceState) return;
    var url = new URL(window.location.href);
    if (state.q.trim()) {
      url.searchParams.set('q', state.q.trim());
    } else {
      url.searchParams.delete('q');
    }
    if (state.cat !== 'all') {
      url.searchParams.set('cat', state.cat);
    } else {
      url.searchParams.delete('cat');
    }
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  }

  function apply() {
    var terms = state.q.toLowerCase().split(/\s+/).filter(Boolean);

    var shownTotal = 0;
    var perCat = { all: 0 };

    groups.forEach(function(group) {
      var catOn = state.cat === 'all' || state.cat === group.cat;
      var groupShown = 0;
      var groupMatches = 0;

      group.sections.forEach(function(section) {
        var sectionShown = 0;
        section.items.forEach(function(item) {
          var matches = true;
          for (var i = 0; i < terms.length; i++) {
            if (item.hay.indexOf(terms[i]) === -1) {
              matches = false;
              break;
            }
          }
          var visible = matches && catOn;
          item.el.classList.toggle('is-hidden', !visible);
          if (matches) {
            groupMatches++;
            perCat.all++;
          }
          if (visible) {
            sectionShown++;
            groupShown++;
          }
        });
        section.el.classList.toggle('is-hidden', sectionShown === 0);
        if (section.countEl) section.countEl.textContent = sectionShown;
      });

      group.el.classList.toggle('is-hidden', groupShown === 0);
      if (group.countEl) group.countEl.textContent = groupShown;
      perCat[group.cat] = groupMatches;
      shownTotal += groupShown;
    });

    catButtons.forEach(function(btn) {
      var id = btn.getAttribute('data-cat');
      var count = perCat[id] || 0;
      var active = state.cat === id;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.classList.toggle('is-empty', count === 0 && !active);
      var countEl = catCountEls[id];
      if (countEl) countEl.textContent = count;
    });

    if (resultEl) {
      var searching = state.q.trim() !== '' || state.cat !== 'all';
      resultEl.textContent = (searching ? shownTotal : total) + ' / ' + total;
    }

    if (emptyEl) emptyEl.hidden = shownTotal !== 0;
    if (groupsEl) groupsEl.hidden = shownTotal === 0;

    if (searchBox) searchBox.classList.toggle('has-value', state.q !== '');
    syncUrl();
  }

  function setCategory(cat) {
    if (state.cat === cat) return;
    state.cat = cat;
    apply();
    var activeBtn = page.querySelector('.bm-cat.is-active');
    if (activeBtn && activeBtn.scrollIntoView) {
      activeBtn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    // Jump back to the top of the shelf when the visible list changes wholesale.
    if (toolbar && window.scrollY > toolbar.offsetTop) {
      window.scrollTo(0, toolbar.offsetTop);
    }
  }

  function clearAll() {
    state.q = '';
    state.cat = 'all';
    if (input) input.value = '';
    apply();
    if (input) input.focus();
  }

  catButtons.forEach(function(btn) {
    btn.addEventListener('click', function() {
      setCategory(btn.getAttribute('data-cat'));
    });
  });

  if (input) {
    input.addEventListener('input', function() {
      state.q = input.value;
      apply();
    });
  }

  if (clearBtn) {
    clearBtn.addEventListener('click', function() {
      state.q = '';
      if (input) {
        input.value = '';
        input.focus();
      }
      apply();
    });
  }

  if (emptyReset) {
    emptyReset.addEventListener('click', clearAll);
  }

  // "/" focuses search, Escape clears or leaves it.
  document.addEventListener('keydown', function(ev) {
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    var target = ev.target || {};
    var tag = (target.tagName || '').toLowerCase();
    var typing = tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;

    if (ev.key === '/' && !typing) {
      if (!input) return;
      ev.preventDefault();
      input.focus();
      input.select();
      return;
    }

    if (ev.key === 'Escape' && input && document.activeElement === input) {
      if (input.value) {
        state.q = '';
        input.value = '';
        apply();
      } else {
        input.blur();
      }
    }
  });

  readUrlState();
  apply();

  var initialActive = page.querySelector('.bm-cat.is-active');
  if (initialActive && initialActive.scrollIntoView) {
    initialActive.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
});
