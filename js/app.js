/* app.js — giao diện ứng dụng quản lý lớp cầu lông (giáo viên + phụ huynh). */
(function () {
  'use strict';

  var CFG = window.APP_CONFIG || {};
  var C = window.BCore;
  var TZ = 'Asia/Ho_Chi_Minh';
  var LS = { token: 'cl_token', email: 'cl_email', cache: 'cl_cache', parent: 'cl_parent_ma', demo: 'cl_demo' };
  var app = document.getElementById('app');

  var state = {
    token: localStorage.getItem(LS.token) || '',
    data: null, bal: {}, loading: false, lastFetch: 0,
    dirty: false, curHash: '', skipHash: false,
    view: { live: false }, acts: {}, modal: null
  };

  // =========================================================================
  // Tiện ích
  // =========================================================================
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function today() {
    var p = {};
    new Intl.DateTimeFormat('en-US', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(new Date()).forEach(function (x) { p[x.type] = x.value; });
    return p.year + '-' + p.month + '-' + p.day;
  }
  var WD = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ nhật'];
  function fmtDate(s) { return s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : ''; }
  function fmtDM(s) { return s ? s.slice(8, 10) + '/' + s.slice(5, 7) : ''; }
  function fmtDay(s) { return WD[C.weekday(s)] + ', ' + fmtDate(s); }
  function fmtMonth(ym) { return 'Tháng ' + (+ym.slice(5, 7)) + '/' + ym.slice(0, 4); }
  function money(n) { return new Intl.NumberFormat('vi-VN').format(Number(n) || 0) + ' đ'; }
  function moneyShort(n) {
    n = Number(n) || 0;
    if (n >= 1e6) return (Math.round(n / 1e5) / 10).toString().replace('.', ',') + ' tr';
    if (n >= 1e3) return Math.round(n / 1e3) + 'k';
    return String(n);
  }
  function byName(a, b) { return String(a.ho_ten || a.ten).localeCompare(String(b.ho_ten || b.ten), 'vi'); }
  function isDemo() { return localStorage.getItem(LS.demo) === '1'; }
  function loggedIn() { return !!state.token || isDemo(); }
  function isIOS() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }
  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }
  function baseUrl() { return location.href.split('#')[0]; }
  function parentLink(ma) { return baseUrl() + '#/hs/' + ma; }
  function telHref(sdt) { return 'tel:' + String(sdt).replace(/[^\d+]/g, ''); }
  function zaloHref(sdt) { return 'https://zalo.me/' + String(sdt).replace(/[^\d]/g, ''); }

  // ----- tra cứu dữ liệu -----
  function D() { return state.data; }
  function S() { return (state.data && state.data.settings) || { nguong_canh_bao: 2, trinh_do: C.DEFAULT_LEVELS }; }
  function rows(t) { return (state.data && state.data[t]) || []; }
  function byId(t, id) { var r = rows(t); for (var i = 0; i < r.length; i++) if (r[i].id === id) return r[i]; return null; }
  function studentName(id) { var h = byId('HocSinh', id); return h ? h.ho_ten : '(đã xóa)'; }
  function groupName(id) { var g = byId('Nhom', id); return g ? g.ten : '(nhóm đã xóa)'; }
  function courtName(id) { var c = byId('San', id); return c ? c.ten : ''; }
  function sessRows(bid) { return rows('DiemDanh').filter(function (d) { return d.buoi_id === bid; }); }
  function sessTitle(b) {
    if (b.loai === 'nhom') return groupName(b.nhom_id);
    var r = sessRows(b.id);
    return r.length ? studentName(r[0].hoc_sinh_id) : 'Học kèm 1-1';
  }
  function studentGroups(hsId) {
    var ids = {};
    rows('ThanhVienNhom').forEach(function (m) { if (m.hoc_sinh_id === hsId) ids[m.nhom_id] = true; });
    return rows('Nhom').filter(function (g) { return ids[g.id] && g.trang_thai !== 'ngung'; });
  }
  function groupMembers(gid) {
    var ids = {};
    rows('ThanhVienNhom').forEach(function (m) { if (m.nhom_id === gid) ids[m.hoc_sinh_id] = true; });
    return rows('HocSinh').filter(function (h) { return ids[h.id]; });
  }
  function activeStudents() { return rows('HocSinh').filter(function (h) { return h.trang_thai !== 'nghi'; }).sort(byName); }
  function activeGroups() { return rows('Nhom').filter(function (g) { return g.trang_thai !== 'ngung'; }).sort(byName); }
  function bal(id) { return state.bal[id] || 0; }
  function lvl(n) { return C.level(n, S().nguong_canh_bao); }
  function pill(n) {
    var lv = lvl(n);
    var txt = lv === 'debt' ? 'Nợ ' + (-n) + ' buổi' : lv === 'zero' ? 'Hết buổi' : n + ' buổi';
    return '<span class="pill ' + (lv === 'ok' ? '' : lv) + '">' + txt + '</span>';
  }
  function canDelete(b) {
    return b.trang_thai !== 'da_diem_danh' && !sessRows(b.id).some(function (d) { return d.trang_thai !== 'chua'; });
  }

  // =========================================================================
  // Gọi máy chủ
  // =========================================================================
  function call(action, payload, extra) {
    var p;
    if (isDemo()) {
      p = window.DemoAPI.call(action, payload || {});
    } else if (!CFG.API_URL) {
      p = Promise.reject(new Error('Chưa cấu hình API_URL trong js/config.js (xem HUONG_DAN.md).'));
    } else {
      var body = { action: action, payload: payload || {}, sessionToken: state.token };
      if (extra) Object.keys(extra).forEach(function (k) { body[k] = extra[k]; });
      p = fetch(CFG.API_URL, {
        method: 'POST', redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // tránh preflight CORS
        body: JSON.stringify(body)
      }).catch(function () {
        throw new Error('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.');
      }).then(function (res) {
        return res.json().catch(function () {
          throw new Error('Máy chủ trả về lỗi (' + res.status + '). Kiểm tra lại bước Deploy Apps Script.');
        });
      });
    }
    return p.then(function (j) {
      if (!j || !j.ok) {
        var err = new Error((j && j.error) || 'Có lỗi xảy ra.');
        err.code = j && j.code;
        if (err.code === 'AUTH') onAuthLost();
        throw err;
      }
      return j;
    });
  }

  function setData(d, noCache) {
    state.data = d;
    state.bal = C.balances(d);
    if (!noCache && !isDemo()) {
      try { localStorage.setItem(LS.cache, JSON.stringify(d)); } catch (e) { /* đầy bộ nhớ: bỏ qua */ }
    }
  }

  function loadData() {
    if (state.loading || !loggedIn()) return;
    state.loading = true;
    var had = !!state.data;
    call('getAll').then(function (j) {
      state.loading = false;
      state.lastFetch = Date.now();
      setData(j.data);
      if ((!had || state.view.live) && !state.modal) {
        var y = window.scrollY;
        render();
        window.scrollTo(0, y);
      }
    }).catch(function (e) {
      state.loading = false;
      if (e.code !== 'AUTH') {
        toast(e.message, true);
        if (!had) app.innerHTML = shell('Lỗi', '<div class="card"><p>' + esc(e.message) + '</p>' +
          '<button class="btn primary block" data-act="retry">Thử lại</button></div>', { nav: true });
        state.acts = { retry: function () { render(); loadData(); } };
      }
    });
  }

  /** Ghi dữ liệu: hiện "Đang lưu…", nhận lại toàn bộ dữ liệu mới. Trả về result, hoặc null nếu lỗi. */
  function mutate(action, payload, okMsg) {
    busy(true);
    return call(action, payload).then(function (j) {
      busy(false);
      setData(j.data);
      state.lastFetch = Date.now();
      if (okMsg) toast(okMsg);
      return j.result || {};
    }).catch(function (e) {
      busy(false);
      if (e.code !== 'AUTH') toast(e.message, true);
      return null;
    });
  }

  function onAuthLost() {
    clearTeacher();
    toast('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.', true);
    location.replace('#/dangnhap');
  }
  function clearTeacher() {
    state.token = '';
    state.data = null;
    state.bal = {};
    localStorage.removeItem(LS.token);
    localStorage.removeItem(LS.cache);
    localStorage.removeItem(LS.email);
  }

  // =========================================================================
  // Giao diện chung: toast, đang lưu, hộp thoại
  // =========================================================================
  var toastTimer;
  function toast(msg, isErr) {
    var old = document.querySelector('.toast');
    if (old) old.remove();
    var t = document.createElement('div');
    t.className = 'toast' + (isErr ? ' err' : '');
    t.textContent = msg;
    document.body.appendChild(t);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.remove(); }, isErr ? 5000 : 2600);
  }
  function busy(on) {
    var b = document.querySelector('.busy');
    if (on && !b) {
      b = document.createElement('div');
      b.className = 'busy';
      b.innerHTML = '<div class="pill-busy"><span class="spin" style="width:14px;height:14px;border-width:2px"></span> Đang lưu…</div>';
      document.body.appendChild(b);
    } else if (!on && b) b.remove();
  }
  function openModal(html, acts, onMount) {
    closeModal();
    var back = document.createElement('div');
    back.className = 'modal-back';
    back.innerHTML = '<div class="modal" role="dialog" aria-modal="true">' + html + '</div>';
    back.addEventListener('click', function (e) { if (e.target === back) closeModal(); });
    document.body.appendChild(back);
    state.modal = { el: back, acts: acts || {} };
    if (onMount) onMount(back);
    return back;
  }
  function closeModal() {
    if (state.modal) { state.modal.el.remove(); state.modal = null; }
  }
  function confirmBox(msg, okText, danger) {
    return new Promise(function (resolve) {
      openModal('<h3>' + esc(msg) + '</h3><div class="btn-row">' +
        '<button class="btn" data-act="no">Thôi</button>' +
        '<button class="btn ' + (danger ? 'danger' : 'primary') + '" data-act="yes">' + esc(okText || 'Đồng ý') + '</button></div>', {
        no: function () { closeModal(); resolve(false); },
        yes: function () { closeModal(); resolve(true); }
      });
    });
  }

  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]');
    if (!el) return;
    var acts = state.modal && state.modal.el.contains(el) ? state.modal.acts : state.acts;
    var fn = acts[el.getAttribute('data-act')];
    if (fn) { e.preventDefault(); fn(el, e); }
  });

  function shell(title, body, opts) {
    opts = opts || {};
    var r = (location.hash.replace(/^#\/?/, '').split(/[/?]/)[0]) || 'lich';
    var navKey = { lich: 'lich', buoi: 'lich', hocsinh: 'hocsinh', thongke: 'thongke', caidat: 'caidat', nhom: 'caidat', san: 'caidat' }[r] || 'lich';
    var left = opts.back ? '<button data-act="back" aria-label="Quay lại">‹</button>' : '';
    var nav = opts.nav === false ? '' :
      '<nav class="bottomnav">' +
      navItem('#/lich', '📅', 'Lịch', navKey === 'lich') +
      navItem('#/hocsinh', '👥', 'Học sinh', navKey === 'hocsinh') +
      navItem('#/thongke', '📊', 'Thống kê', navKey === 'thongke') +
      navItem('#/caidat', '⚙️', 'Cài đặt', navKey === 'caidat') + '</nav>';
    return (isDemo() ? '<div class="demo-flag">Chế độ DÙNG THỬ — dữ liệu mẫu chỉ lưu trên máy này</div>' : '') +
      '<header class="topbar">' + left + '<h1>' + title + '</h1>' + (opts.right || '') + '</header>' +
      '<main' + (opts.nav === false ? ' class="no-nav"' : '') + '>' + body + '</main>' +
      (opts.fab ? '<button class="fab" data-act="fab" aria-label="Thêm">+</button>' : '') + nav;
  }
  function navItem(href, ic, label, on) {
    return '<a href="' + href + '"' + (on ? ' class="active"' : '') + '><span class="ic">' + ic + '</span>' + label + '</a>';
  }
  function goBack(fallback) {
    if (history.length > 1 && state.cameFromApp) history.back();
    else location.hash = fallback || '#/lich';
  }

  // =========================================================================
  // Điều hướng
  // =========================================================================
  function parseHash() {
    var h = location.hash.replace(/^#\/?/, '');
    var i = h.indexOf('?');
    var path = i >= 0 ? h.slice(0, i) : h;
    var q = new URLSearchParams(i >= 0 ? h.slice(i + 1) : '');
    var parts = path.split('/').filter(Boolean).map(function (x) { return decodeURIComponent(x); });
    return { parts: parts, q: q };
  }

  window.addEventListener('hashchange', function () {
    if (state.skipHash) { state.skipHash = false; return; }
    if (state.dirty && !window.confirm('Bạn có thay đổi chưa lưu. Rời trang này?')) {
      state.skipHash = true;
      location.hash = state.curHash;
      return;
    }
    state.cameFromApp = true;
    render();
    window.scrollTo(0, 0);
  });

  function render() {
    var ph = parseHash(), parts = ph.parts, q = ph.q, r = parts[0] || '';
    state.curHash = location.hash;
    state.dirty = false;
    state.view = { live: false };
    state.acts = { back: function () { goBack(); } };
    closeModal();

    if (r === 'hs' && parts[1]) return viewParent(parts[1]);
    if (r === 'dangnhap') return viewLogin();

    if (!loggedIn()) {
      var ma = localStorage.getItem(LS.parent);
      if (!r && ma) return location.replace('#/hs/' + ma);
      return location.replace('#/dangnhap');
    }
    if (!state.data) {
      app.innerHTML = shell('Lớp Cầu Lông', '<div class="loading"><span class="spin"></span><p>Đang tải dữ liệu…</p></div>');
      loadData();
      return;
    }

    switch (r) {
      case 'buoi':
        if (parts[1] === 'moi') return viewSessionForm(null, q);
        if (parts[2] === 'sua') return viewSessionForm(parts[1], q);
        return viewAttendance(parts[1]);
      case 'hocsinh':
        if (!parts[1]) return viewStudents(q);
        if (parts[1] === 'moi') return viewStudentForm(null);
        if (parts[2] === 'sua') return viewStudentForm(parts[1]);
        return viewStudent(parts[1], q);
      case 'thongke': return viewStats(parts[1]);
      case 'caidat': return viewSettings();
      case 'nhom': return viewGroupForm(parts[1] === 'moi' ? null : parts[1]);
      case 'san': return viewCourtForm(parts[1] === 'moi' ? null : parts[1]);
      default: return viewWeek(parts[0] === 'lich' ? parts[1] : null);
    }
  }

  function notFound(what) {
    app.innerHTML = shell('Không tìm thấy', '<div class="card">Không tìm thấy ' + esc(what) + '. Có thể đã bị xóa.</div>', { back: true });
  }

  // =========================================================================
  // 6.1 LỊCH TUẦN
  // =========================================================================
  function alertCounts() {
    var c = { low: 0, zero: 0, debt: 0 };
    activeStudents().forEach(function (h) { var lv = lvl(bal(h.id)); if (lv !== 'ok') c[lv]++; });
    return c;
  }

  function sessCard(b) {
    var rs = sessRows(b.id);
    var co = rs.filter(function (d) { return d.trang_thai === 'co_mat'; }).length;
    var st, cls = 'sess';
    if (b.loai === '1-1') cls += ' one';
    if (b.trang_thai === 'huy') { st = '<div class="st">Đã hủy</div>'; cls += ' cancel'; }
    else if (b.trang_thai === 'da_diem_danh') { st = '<div class="st ok">✓ ' + co + '/' + rs.length + '</div>'; cls += ' done'; }
    else st = '<div class="st muted">' + rs.length + ' HS</div>';
    var court = courtName(b.san_id);
    return '<a class="' + cls + '" href="#/buoi/' + esc(b.id) + '">' +
      '<div class="time">' + esc(b.gio_bat_dau) + '<small>' + esc(b.gio_ket_thuc) + '</small></div>' +
      '<div class="grow"><div class="t1 ellipsis">' + (b.loai === '1-1' ? '<span class="tag">1-1</span> ' : '') + esc(sessTitle(b)) + '</div>' +
      '<div class="t2 ellipsis">' + (court ? '📍 ' + esc(court) : 'Chưa chọn sân') + '</div></div>' + st + '</a>';
  }

  function viewWeek(wsParam) {
    var t = today();
    var ws = wsParam && C.isDate(wsParam) ? C.mondayOf(wsParam) : C.mondayOf(t);
    var we = C.addDays(ws, 6);
    state.view.live = true;
    var sessions = rows('BuoiHoc').filter(function (b) { return b.ngay >= ws && b.ngay <= we; }).sort(C.byTime);

    var c = alertCounts(), total = c.low + c.zero + c.debt, alert = '';
    if (total) {
      var bits = [];
      if (c.debt) bits.push(c.debt + ' nợ buổi');
      if (c.zero) bits.push(c.zero + ' hết buổi');
      if (c.low) bits.push(c.low + ' sắp hết');
      alert = '<a class="alertbar' + (c.debt ? ' debt' : '') + '" href="#/hocsinh?loc=canhbao">⚠️ <span>' + total +
        ' học sinh cần nạp buổi <span class="small">(' + bits.join(', ') + ')</span></span><span class="go">›</span></a>';
    }

    var days = '';
    for (var i = 0; i < 7; i++) {
      var d = C.addDays(ws, i);
      var list = sessions.filter(function (b) { return b.ngay === d; });
      days += '<section class="day"><div class="dayhead' + (d === t ? ' today' : '') + '"><span class="d">' + WD[i] + ', ' + fmtDM(d) + '</span>' +
        '<button class="add" data-act="addOn" data-d="' + d + '" aria-label="Thêm buổi ngày ' + fmtDM(d) + '">+</button></div>' +
        (list.length ? list.map(sessCard).join('') : '<div class="empty-day">Không có buổi</div>') + '</section>';
    }
    var copyable = sessions.filter(function (b) { return b.trang_thai !== 'huy'; }).length;
    var body = alert +
      '<div class="weeknav"><button class="btn small" data-act="prev" aria-label="Tuần trước">‹</button>' +
      '<div class="title">' + fmtDM(ws) + ' – ' + fmtDate(we) + '</div>' +
      '<button class="btn small" data-act="next" aria-label="Tuần sau">›</button></div>' +
      '<div class="btn-row" style="margin-bottom:10px">' +
      (ws !== C.mondayOf(t) ? '<button class="btn small" data-act="today">Về tuần này</button>' : '') +
      '<button class="btn small" data-act="copyWeek"' + (copyable ? '' : ' disabled') + '>⧉ Sao chép tuần sang tuần sau</button></div>' +
      days;

    app.innerHTML = shell('Lịch tuần', body, { fab: true, right: '<button data-act="today" aria-label="Hôm nay">Hôm nay</button>' });

    function goWeek(x) { location.hash = '#/lich/' + x; }
    state.acts.prev = function () { goWeek(C.addDays(ws, -7)); };
    state.acts.next = function () { goWeek(C.addDays(ws, 7)); };
    state.acts.today = function () { location.hash = '#/lich'; };
    state.acts.fab = function () { location.hash = '#/buoi/moi?ngay=' + (t >= ws && t <= we ? t : ws); };
    state.acts.addOn = function (el) { location.hash = '#/buoi/moi?ngay=' + el.getAttribute('data-d'); };
    state.acts.copyWeek = function () {
      confirmBox('Sao chép ' + copyable + ' buổi (trừ buổi đã hủy) của tuần ' + fmtDM(ws) + '–' + fmtDM(we) +
        ' sang tuần ' + fmtDM(C.addDays(ws, 7)) + '–' + fmtDM(C.addDays(we, 7)) + '?', 'Sao chép').then(function (ok) {
        if (!ok) return;
        mutate('copyWeek', { week_start: ws }).then(function (r) {
          if (!r) return;
          toast('Đã tạo ' + r.created + ' buổi' + (r.skipped ? ', bỏ qua ' + r.skipped + ' buổi đã có sẵn' : '') + '.');
          goWeek(C.addDays(ws, 7));
        });
      });
    };
    // Vuốt trái/phải để đổi tuần
    var main = app.querySelector('main'), sx = 0, sy = 0;
    main.addEventListener('touchstart', function (e) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
    main.addEventListener('touchend', function (e) {
      var dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
      if (Math.abs(dx) > 70 && Math.abs(dy) < 50) goWeek(C.addDays(ws, dx < 0 ? 7 : -7));
    }, { passive: true });
  }

  // =========================================================================
  // 6.2 TẠO / SỬA BUỔI
  // =========================================================================
  function pickStudents(excludeIds, title) {
    return new Promise(function (resolve) {
      var ex = {};
      (excludeIds || []).forEach(function (x) { ex[x] = true; });
      var list = activeStudents().filter(function (h) { return !ex[h.id]; });
      var html = '<h3>' + esc(title || 'Thêm học sinh') + '</h3>' +
        (list.length ? '<input type="search" placeholder="Tìm tên…" data-role="q" style="margin-bottom:8px">' +
          '<div data-role="list" style="max-height:50vh;overflow-y:auto">' + list.map(function (h) {
            return '<label class="check" data-name="' + esc(h.ho_ten.toLowerCase()) + '"><input type="checkbox" value="' + esc(h.id) + '">' +
              '<span class="grow">' + esc(h.ho_ten) + '</span>' + pill(bal(h.id)) + '</label>';
          }).join('') + '</div>' : '<p class="muted">Không còn học sinh nào để thêm.</p>') +
        '<div class="btn-row"><button class="btn" data-act="cancel">Thôi</button><button class="btn primary" data-act="ok">Thêm</button></div>';
      openModal(html, {
        cancel: function () { closeModal(); resolve([]); },
        ok: function (el) {
          var ids = Array.prototype.map.call(state.modal.el.querySelectorAll('input[type=checkbox]:checked'), function (x) { return x.value; });
          closeModal();
          resolve(ids);
        }
      }, function (m) {
        var qi = m.querySelector('[data-role=q]');
        if (qi) qi.addEventListener('input', function () {
          var s = qi.value.trim().toLowerCase();
          m.querySelectorAll('label.check').forEach(function (l) { l.classList.toggle('hidden', s && l.getAttribute('data-name').indexOf(s) < 0); });
        });
      });
    });
  }

  function viewSessionForm(id, q) {
    var old = id ? byId('BuoiHoc', id) : null;
    if (id && !old) return notFound('buổi học');
    var f;
    if (old) {
      f = { loai: old.loai, nhom_id: old.nhom_id, ngay: old.ngay, gio_bat_dau: old.gio_bat_dau, gio_ket_thuc: old.gio_ket_thuc,
        san_id: old.san_id, ghi_chu: old.ghi_chu, ids: sessRows(old.id).map(function (d) { return d.hoc_sinh_id; }) };
    } else {
      var ngay = q.get('ngay');
      f = { loai: 'nhom', nhom_id: '', ngay: C.isDate(ngay) ? ngay : today(), gio_bat_dau: '18:00', gio_ket_thuc: '19:30',
        san_id: rows('San').length === 1 ? rows('San')[0].id : '', ghi_chu: '', ids: [] };
    }
    var original = old ? f.ids.slice() : [];

    function draw() {
      var groups = activeGroups();
      if (f.nhom_id && !groups.some(function (g) { return g.id === f.nhom_id; })) {
        var g0 = byId('Nhom', f.nhom_id);
        if (g0) groups.push(g0);
      }
      var studs = activeStudents();
      var courts = rows('San').slice().sort(byName);
      var who;
      if (f.loai === 'nhom') {
        who = '<label class="f"><span>Nhóm</span><select data-f="nhom_id"><option value="">— Chọn nhóm —</option>' +
          groups.map(function (g) { return '<option value="' + esc(g.id) + '"' + (g.id === f.nhom_id ? ' selected' : '') + '>' + esc(g.ten) + '</option>'; }).join('') +
          '</select></label>' +
          (groups.length ? '' : '<div class="notice warn">Chưa có nhóm nào. <a href="#/nhom/moi">Tạo nhóm</a> trong Cài đặt trước.</div>') +
          '<div class="card"><h2>Học sinh trong buổi (' + f.ids.length + ')</h2>' +
          (f.ids.length ? f.ids.map(function (sid) {
            return '<div class="row" style="padding:6px 0;border-bottom:1px solid var(--border)"><span class="grow">' + esc(studentName(sid)) + '</span>' +
              '<button class="btn small" data-act="rm" data-id="' + esc(sid) + '" aria-label="Bỏ">✕</button></div>';
          }).join('') : '<p class="muted small">Chọn nhóm để tự có danh sách, hoặc thêm học sinh lẻ.</p>') +
          '<button class="linkbtn" data-act="add">+ Thêm học sinh lẻ</button></div>';
      } else {
        who = '<label class="f"><span>Học sinh</span><select data-f="hs1"><option value="">— Chọn học sinh —</option>' +
          studs.map(function (h) { return '<option value="' + esc(h.id) + '"' + (h.id === f.ids[0] ? ' selected' : '') + '>' + esc(h.ho_ten) + '</option>'; }).join('') +
          (f.ids[0] && !studs.some(function (h) { return h.id === f.ids[0]; }) ? '<option value="' + esc(f.ids[0]) + '" selected>' + esc(studentName(f.ids[0])) + '</option>' : '') +
          '</select></label>';
      }
      var body =
        '<div class="seg"><button data-act="loai" data-v="nhom" class="' + (f.loai === 'nhom' ? 'on' : '') + '">Lớp nhóm</button>' +
        '<button data-act="loai" data-v="1-1" class="' + (f.loai === '1-1' ? 'on' : '') + '">Học kèm 1-1</button></div>' +
        who +
        '<label class="f"><span>Ngày</span><input type="date" data-f="ngay" value="' + esc(f.ngay) + '"></label>' +
        '<div class="two"><label class="f"><span>Bắt đầu</span><input type="time" data-f="gio_bat_dau" value="' + esc(f.gio_bat_dau) + '"></label>' +
        '<label class="f"><span>Kết thúc</span><input type="time" data-f="gio_ket_thuc" value="' + esc(f.gio_ket_thuc) + '"></label></div>' +
        '<label class="f"><span>Sân</span><select data-f="san_id"><option value="">— Chưa chọn —</option>' +
        courts.map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === f.san_id ? ' selected' : '') + '>' + esc(c.ten) + '</option>'; }).join('') +
        '</select></label>' +
        (courts.length ? '' : '<p class="small muted" style="margin-top:-6px">Chưa có sân. <a href="#/san/moi">Thêm sân</a> trong Cài đặt.</p>') +
        '<label class="f"><span>Ghi chú (tùy chọn)</span><textarea data-f="ghi_chu" placeholder="VD: tập cầu lốp">' + esc(f.ghi_chu) + '</textarea></label>' +
        '<button class="btn primary block" data-act="save">' + (old ? 'Lưu thay đổi' : 'Tạo buổi') + '</button>';
      app.innerHTML = shell(old ? 'Sửa buổi' : 'Tạo buổi', body, { back: true });

      app.querySelectorAll('[data-f]').forEach(function (el) {
        el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', function () {
          var k = el.getAttribute('data-f');
          state.dirty = true;
          if (k === 'nhom_id') {
            f.nhom_id = el.value;
            var g = byId('Nhom', f.nhom_id);
            if (g) {
              if (g.san_mac_dinh) f.san_id = g.san_mac_dinh;
              if (g.gio_bat_dau) { f.gio_bat_dau = g.gio_bat_dau; f.gio_ket_thuc = g.gio_ket_thuc; }
              f.ids = groupMembers(g.id).filter(function (h) { return h.trang_thai !== 'nghi'; }).sort(byName).map(function (h) { return h.id; });
            } else f.ids = [];
            draw();
            state.dirty = true;
          } else if (k === 'hs1') {
            f.ids = el.value ? [el.value] : [];
          } else f[k] = el.value;
        });
      });
    }
    draw();

    state.acts.loai = function (el) {
      var v = el.getAttribute('data-v');
      if (v === f.loai) return;
      f.loai = v;
      f.ids = [];
      if (v === 'nhom') f.nhom_id = '';
      draw();
      state.dirty = true;
    };
    state.acts.rm = function (el) {
      var sid = el.getAttribute('data-id');
      f.ids = f.ids.filter(function (x) { return x !== sid; });
      draw();
      state.dirty = true;
    };
    state.acts.add = function () {
      pickStudents(f.ids, 'Thêm học sinh vào buổi').then(function (ids) {
        if (!ids.length) return;
        f.ids = f.ids.concat(ids);
        draw();
        state.dirty = true;
      });
    };
    state.acts.save = function () {
      if (f.loai === 'nhom' && !f.nhom_id) return toast('Vui lòng chọn nhóm.', true);
      if (f.loai === '1-1' && f.ids.length !== 1) return toast('Vui lòng chọn học sinh.', true);
      if (!C.isDate(f.ngay)) return toast('Vui lòng chọn ngày.', true);
      if (!C.isTime(f.gio_bat_dau) || !C.isTime(f.gio_ket_thuc)) return toast('Vui lòng nhập giờ.', true);
      if (f.gio_bat_dau >= f.gio_ket_thuc) return toast('Giờ kết thúc phải sau giờ bắt đầu.', true);
      var marked = {};
      if (old) sessRows(old.id).forEach(function (d) { if (d.trang_thai !== 'chua') marked[d.hoc_sinh_id] = true; });
      var lost = original.filter(function (x) { return f.ids.indexOf(x) < 0 && marked[x]; });
      var go = lost.length ? confirmBox('Bỏ ' + lost.length + ' học sinh đã được điểm danh khỏi buổi này? Điểm danh của các em ở buổi này sẽ bị xóa.', 'Vẫn lưu', true) : Promise.resolve(true);
      go.then(function (ok) {
        if (!ok) return;
        mutate('saveSession', {
          id: old ? old.id : '', loai: f.loai, nhom_id: f.loai === 'nhom' ? f.nhom_id : '', ngay: f.ngay,
          gio_bat_dau: f.gio_bat_dau, gio_ket_thuc: f.gio_ket_thuc, san_id: f.san_id, ghi_chu: f.ghi_chu, hoc_sinh_ids: f.ids
        }, old ? 'Đã lưu buổi học.' : 'Đã tạo buổi học.').then(function (r) {
          if (!r) return;
          state.dirty = false;
          location.hash = old ? '#/buoi/' + old.id : '#/lich/' + C.mondayOf(f.ngay);
        });
      });
    };
  }

  function copySessionModal(b) {
    var opts = [7, 14, 21, 28].map(function (n) { return C.addDays(b.ngay, n); });
    var extra = [];
    function draw() {
      var all = opts.concat(extra);
      return '<h3>Sao chép buổi</h3><p class="small muted" style="margin-top:-6px">Tạo buổi mới cùng loại, nhóm, giờ, sân. ' +
        (b.loai === 'nhom' ? 'Danh sách HS lấy theo thành viên đang học hiện tại của nhóm.' : 'Cùng học sinh.') + '</p>' +
        all.map(function (d, i) {
          return '<label class="check"><input type="checkbox" value="' + d + '"' + (i === 0 || i >= opts.length ? ' checked' : '') + '><span>' + fmtDay(d) + '</span></label>';
        }).join('') +
        '<div class="row" style="margin-top:10px"><input type="date" data-role="d" class="grow"><button class="btn" data-act="addDate">Thêm ngày</button></div>' +
        '<div class="btn-row" style="margin-top:12px"><button class="btn" data-act="cancel">Thôi</button><button class="btn primary" data-act="ok">Sao chép</button></div>';
    }
    var acts = {
      cancel: closeModal,
      addDate: function () {
        var v = state.modal.el.querySelector('[data-role=d]').value;
        if (!C.isDate(v)) return toast('Chọn ngày trước khi thêm.', true);
        var checked = currentChecked();
        if (opts.concat(extra).indexOf(v) < 0) extra.push(v);
        state.modal.el.querySelector('.modal').innerHTML = draw();
        restore(checked.concat([v]));
      },
      ok: function () {
        var dates = currentChecked();
        if (!dates.length) return toast('Chọn ít nhất một ngày.', true);
        closeModal();
        mutate('copySession', { id: b.id, dates: dates }).then(function (r) {
          if (!r) return;
          toast('Đã tạo ' + r.created + ' buổi' + (r.skipped ? ', bỏ qua ' + r.skipped + ' buổi đã có sẵn' : '') + '.');
          render();
        });
      }
    };
    function currentChecked() {
      return Array.prototype.map.call(state.modal.el.querySelectorAll('input[type=checkbox]:checked'), function (x) { return x.value; });
    }
    function restore(vals) {
      state.modal.el.querySelectorAll('input[type=checkbox]').forEach(function (x) { x.checked = vals.indexOf(x.value) >= 0; });
    }
    openModal(draw(), acts);
  }

  // =========================================================================
  // 6.3 ĐIỂM DANH
  // =========================================================================
  function viewAttendance(id) {
    var b = byId('BuoiHoc', id);
    if (!b) return notFound('buổi học');
    var cancelled = b.trang_thai === 'huy';
    var saved = {};
    var local = sessRows(b.id).map(function (d) {
      saved[d.hoc_sinh_id] = d.trang_thai;
      return { hoc_sinh_id: d.hoc_sinh_id, trang_thai: d.trang_thai, nhan_xet: d.nhan_xet || '', open: !!d.nhan_xet };
    }).sort(function (a, c) { return studentName(a.hoc_sinh_id).localeCompare(studentName(c.hoc_sinh_id), 'vi'); });
    var note = b.ghi_chu || '';

    function projected(r) {
      var base = bal(r.hoc_sinh_id) + (saved[r.hoc_sinh_id] === 'co_mat' && !cancelled ? 1 : 0);
      return base - (r.trang_thai === 'co_mat' && !cancelled ? 1 : 0);
    }
    function rowHtml(r, i) {
      var h = byId('HocSinh', r.hoc_sinh_id);
      return '<div class="att" data-i="' + i + '"><div class="row"><div class="grow">' +
        '<div class="name ellipsis">' + (h ? '<a href="#/hocsinh/' + esc(h.id) + '" style="color:inherit;text-decoration:none">' + esc(h.ho_ten) + '</a>' : '(đã xóa)') + '</div>' +
        '<div>' + pill(projected(r)) + '</div></div>' +
        (cancelled ? '<div class="small muted">' + ({ co_mat: 'Có mặt', vang: 'Vắng', chua: '' }[r.trang_thai]) + '</div>' :
          '<div class="btns"><button class="co' + (r.trang_thai === 'co_mat' ? ' on' : '') + '" data-act="mark" data-i="' + i + '" data-v="co_mat">Có mặt</button>' +
          '<button class="vang' + (r.trang_thai === 'vang' ? ' on' : '') + '" data-act="mark" data-i="' + i + '" data-v="vang">Vắng</button></div>') +
        '</div>' +
        (cancelled ? (r.nhan_xet ? '<div class="small muted" style="margin-top:4px">' + esc(r.nhan_xet) + '</div>' : '') :
          '<div class="tools"><button data-act="note" data-i="' + i + '">💬 ' + (r.nhan_xet ? 'Nhận xét ✓' : 'Nhận xét') + '</button>' +
          (r.trang_thai === 'chua' || !saved[r.hoc_sinh_id] ? '<button class="rm" data-act="remove" data-i="' + i + '">Bỏ khỏi buổi</button>' : '') + '</div>' +
          (r.open ? '<textarea data-note="' + i + '" placeholder="Tiến bộ, điểm cần cải thiện… (phụ huynh xem được)">' + esc(r.nhan_xet) + '</textarea>' : '')) +
        '</div>';
    }
    function summary() {
      var c = { co_mat: 0, vang: 0, chua: 0 };
      local.forEach(function (r) { c[r.trang_thai]++; });
      return '<div class="sumline"><span>Có mặt <b>' + c.co_mat + '</b></span><span>Vắng <b>' + c.vang + '</b></span><span>Chưa <b>' + c.chua + '</b></span></div>';
    }
    function drawList() {
      app.querySelector('[data-role=list]').innerHTML = local.length ? local.map(rowHtml).join('') :
        '<div class="att muted">Chưa có học sinh trong buổi này.</div>';
      app.querySelector('[data-role=sum]').innerHTML = summary();
      app.querySelectorAll('textarea[data-note]').forEach(function (ta) {
        ta.addEventListener('input', function () { local[+ta.getAttribute('data-note')].nhan_xet = ta.value; state.dirty = true; });
      });
    }

    var court = byId('San', b.san_id);
    var statusTxt = cancelled ? '<span class="pill gray">Đã hủy</span>' : b.trang_thai === 'da_diem_danh' ? '<span class="pill">✓ Đã điểm danh</span>' : '<span class="pill gray">Chưa điểm danh</span>';
    var head = '<div class="card"><div class="row"><div class="grow"><div style="font-weight:700;font-size:17px">' +
      (b.loai === '1-1' ? '<span class="tag">1-1</span> ' : '') + esc(sessTitle(b)) + '</div>' +
      '<div class="muted">' + fmtDay(b.ngay) + ' · ' + esc(b.gio_bat_dau) + '–' + esc(b.gio_ket_thuc) + '</div>' +
      '<div class="muted small">' + (court ? '📍 ' + esc(court.ten) + (court.link_ban_do ? ' · <a href="' + esc(court.link_ban_do) + '" target="_blank" rel="noopener">Bản đồ</a>' : '') : 'Chưa chọn sân') + '</div>' +
      '</div>' + statusTxt + '</div>' +
      '<div class="btn-row" style="margin-top:12px"><a class="btn small" href="#/buoi/' + esc(b.id) + '/sua">✏️ Sửa</a>' +
      '<button class="btn small" data-act="copy">⧉ Sao chép</button>' +
      (cancelled ? '<button class="btn small" data-act="restore">↺ Khôi phục</button>' : '<button class="btn small danger" data-act="cancel">Hủy buổi</button>') +
      (canDelete(b) ? '<button class="btn small danger" data-act="del">🗑 Xóa</button>' : '') + '</div></div>';

    var body = head +
      (cancelled ? '<div class="notice warn">Buổi này đã hủy: các lượt có mặt không bị trừ buổi. Bấm “Khôi phục” nếu muốn điểm danh.</div>' : '') +
      '<div class="row" style="margin:4px 2px 8px"><div class="grow" data-role="sum"></div>' +
      (cancelled ? '' : '<button class="btn small" data-act="all">✓ Tất cả có mặt</button>') + '</div>' +
      '<div class="list" data-role="list"></div>' +
      (cancelled ? '' : '<button class="btn block" data-act="addStu">+ Thêm học sinh (học bù)</button><div class="spacer"></div>' +
        '<label class="f"><span>Ghi chú buổi học</span><textarea data-role="gnote" placeholder="Nội dung buổi tập…">' + esc(note) + '</textarea></label>' +
        '<div class="stickybar"><div class="inner"><button class="btn primary block" data-act="save">Lưu điểm danh</button></div></div>');

    app.innerHTML = shell('Điểm danh', body, { back: true });
    drawList();
    var gn = app.querySelector('[data-role=gnote]');
    if (gn) gn.addEventListener('input', function () { note = gn.value; state.dirty = true; });

    state.acts.back = function () { goBack('#/lich/' + C.mondayOf(b.ngay)); };
    state.acts.mark = function (el) {
      var r = local[+el.getAttribute('data-i')], v = el.getAttribute('data-v');
      r.trang_thai = r.trang_thai === v ? 'chua' : v;
      state.dirty = true;
      drawList();
    };
    state.acts.all = function () {
      local.forEach(function (r) { r.trang_thai = 'co_mat'; });
      state.dirty = true;
      drawList();
    };
    state.acts.note = function (el) {
      var i = +el.getAttribute('data-i');
      local[i].open = !local[i].open;
      drawList();
      var ta = app.querySelector('textarea[data-note="' + i + '"]');
      if (ta) ta.focus();
    };
    state.acts.remove = function (el) {
      local.splice(+el.getAttribute('data-i'), 1);
      state.dirty = true;
      drawList();
    };
    state.acts.addStu = function () {
      pickStudents(local.map(function (r) { return r.hoc_sinh_id; }), 'Thêm học sinh (học bù)').then(function (ids) {
        ids.forEach(function (x) { local.push({ hoc_sinh_id: x, trang_thai: 'chua', nhan_xet: '', open: false }); });
        if (ids.length) { state.dirty = true; drawList(); }
      });
    };
    state.acts.save = function () {
      var chua = local.filter(function (r) { return r.trang_thai === 'chua'; }).length;
      var go = chua ? confirmBox('Còn ' + chua + ' học sinh chưa điểm danh. Vẫn lưu?', 'Vẫn lưu') : Promise.resolve(true);
      go.then(function (ok) {
        if (!ok) return;
        mutate('saveAttendance', {
          buoi_id: b.id, ghi_chu: note,
          rows: local.map(function (r) { return { hoc_sinh_id: r.hoc_sinh_id, trang_thai: r.trang_thai, nhan_xet: r.nhan_xet }; })
        }, 'Đã lưu điểm danh.').then(function (r) {
          if (!r) return;
          state.dirty = false;
          location.hash = '#/lich/' + C.mondayOf(b.ngay);
        });
      });
    };
    function guardDirty() {
      if (!state.dirty) return Promise.resolve(true);
      return confirmBox('Bạn có điểm danh chưa lưu. Bỏ qua thay đổi?', 'Bỏ qua', true);
    }
    state.acts.copy = function () { copySessionModal(b); };
    state.acts.cancel = function () {
      guardDirty().then(function (ok) {
        if (!ok) return;
        return confirmBox('Hủy buổi này? Buổi vẫn được giữ lại, các lượt có mặt sẽ không bị trừ buổi.', 'Hủy buổi', true).then(function (ok2) {
          if (ok2) mutate('cancelSession', { id: b.id, huy: true }, 'Đã hủy buổi.').then(function (r) { if (r) render(); });
        });
      });
    };
    state.acts.restore = function () {
      mutate('cancelSession', { id: b.id, huy: false }, 'Đã khôi phục buổi.').then(function (r) { if (r) render(); });
    };
    state.acts.del = function () {
      confirmBox('Xóa hẳn buổi này? Không thể hoàn tác.', 'Xóa', true).then(function (ok) {
        if (!ok) return;
        mutate('deleteSession', { id: b.id }, 'Đã xóa buổi.').then(function (r) {
          if (r) { state.dirty = false; location.hash = '#/lich/' + C.mondayOf(b.ngay); }
        });
      });
    };
  }

  // =========================================================================
  // 6.4 DANH SÁCH HỌC SINH
  // =========================================================================
  function viewStudents(q) {
    state.view.live = true;
    var loc = q.get('loc') || 'dang_hoc';
    var nhom = q.get('nhom') || '';
    var all = rows('HocSinh');
    var act = all.filter(function (h) { return h.trang_thai !== 'nghi'; });
    var warn = act.filter(function (h) { return lvl(bal(h.id)) !== 'ok'; });
    var quit = all.filter(function (h) { return h.trang_thai === 'nghi'; });
    var base = loc === 'canhbao' ? warn : loc === 'nghi' ? quit : act;
    if (nhom) {
      var mem = {};
      rows('ThanhVienNhom').forEach(function (m) { if (m.nhom_id === nhom) mem[m.hoc_sinh_id] = true; });
      base = base.filter(function (h) { return mem[h.id]; });
    }
    base = base.slice().sort(function (a, b) { return (bal(a.id) - bal(b.id)) || byName(a, b); });

    function chip(k, label, n) {
      var qs = new URLSearchParams();
      if (k !== 'dang_hoc') qs.set('loc', k);
      if (nhom) qs.set('nhom', nhom);
      return '<a class="chip' + (loc === k ? ' on' : '') + '" href="#/hocsinh' + (qs.toString() ? '?' + qs : '') + '" style="text-decoration:none;color:inherit">' + label + ' (' + n + ')</a>';
    }
    var groups = rows('Nhom').slice().sort(byName);
    var body =
      '<input type="search" data-role="q" placeholder="🔍 Tìm theo tên…" style="margin-bottom:10px">' +
      '<div class="chips">' + chip('dang_hoc', 'Đang học', act.length) + chip('canhbao', '⚠️ Sắp hết / nợ', warn.length) + chip('nghi', 'Đã nghỉ', quit.length) + '</div>' +
      (groups.length ? '<select data-role="g" style="margin-bottom:10px"><option value="">Tất cả nhóm</option>' +
        groups.map(function (g) { return '<option value="' + esc(g.id) + '"' + (g.id === nhom ? ' selected' : '') + '>' + esc(g.ten) + (g.trang_thai === 'ngung' ? ' (ngừng)' : '') + '</option>'; }).join('') + '</select>' : '') +
      '<div class="list" data-role="list">' + (base.length ? base.map(function (h) {
        var gs = studentGroups(h.id).map(function (g) { return g.ten; }).join(', ');
        return '<a class="item' + (h.trang_thai === 'nghi' ? ' dim' : '') + '" href="#/hocsinh/' + esc(h.id) + '" data-name="' + esc(h.ho_ten.toLowerCase()) + '">' +
          '<div class="grow"><div class="t1 ellipsis">' + esc(h.ho_ten) + '</div><div class="t2 ellipsis">' +
          esc([h.trinh_do, gs].filter(Boolean).join(' · ') || '—') + '</div></div>' + pill(bal(h.id)) + '</a>';
      }).join('') : '<div class="item muted">' + (all.length ? 'Không có học sinh phù hợp.' : 'Chưa có học sinh. Bấm + để thêm.') + '</div>') + '</div>';

    app.innerHTML = shell('Học sinh', body, { fab: true });
    state.acts.fab = function () { location.hash = '#/hocsinh/moi'; };
    var qi = app.querySelector('[data-role=q]');
    qi.addEventListener('input', function () {
      var s = qi.value.trim().toLowerCase();
      app.querySelectorAll('[data-role=list] .item[data-name]').forEach(function (it) {
        it.classList.toggle('hidden', !!s && it.getAttribute('data-name').indexOf(s) < 0);
      });
    });
    var gs = app.querySelector('[data-role=g]');
    if (gs) gs.addEventListener('change', function () {
      var qs = new URLSearchParams();
      if (loc !== 'dang_hoc') qs.set('loc', loc);
      if (gs.value) qs.set('nhom', gs.value);
      location.hash = '#/hocsinh' + (qs.toString() ? '?' + qs : '');
    });
  }

  // =========================================================================
  // 6.5 CHI TIẾT HỌC SINH
  // =========================================================================
  function viewStudent(id, q) {
    var h = byId('HocSinh', id);
    if (!h) return notFound('học sinh');
    state.view.live = true;
    var tab = q.get('tab') || 'dd';
    var n = bal(h.id), lv = lvl(n);
    var t = today();
    var gs = studentGroups(h.id).map(function (g) { return g.ten; }).join(', ');
    var sessions = {};
    rows('BuoiHoc').forEach(function (b) { sessions[b.id] = b; });
    var mine = rows('DiemDanh').filter(function (d) { return d.hoc_sinh_id === h.id && sessions[d.buoi_id]; });

    var bigTxt = lv === 'debt' ? 'Đang nợ ' + (-n) + ' buổi' : lv === 'zero' ? 'Hết buổi' : lv === 'low' ? 'Sắp hết buổi' : 'buổi còn lại';
    var info =
      '<div class="bigbal ' + (lv === 'ok' ? '' : lv) + '"><div class="num">' + n + '</div><div class="lbl">' + bigTxt + '</div></div>' +
      '<div class="btn-row" style="margin-bottom:12px"><button class="btn primary" data-act="nap">💳 Nạp gói</button>' +
      '<button class="btn" data-act="link">🔗 Link phụ huynh</button></div>' +
      '<div class="card">' +
      (h.sdt ? '<div class="row" style="margin-bottom:8px"><div class="grow"><div class="small muted">SĐT</div><div style="font-weight:600">' + esc(h.sdt) + '</div></div>' +
        '<a class="btn small" href="' + esc(telHref(h.sdt)) + '">📞 Gọi</a><a class="btn small" href="' + esc(zaloHref(h.sdt)) + '" target="_blank" rel="noopener">Zalo</a></div>' : '') +
      '<div class="two small"><div><div class="muted">Năm sinh</div><div>' + esc(h.nam_sinh || '—') + '</div></div>' +
      '<div><div class="muted">Trình độ</div><div>' + esc(h.trinh_do || '—') + '</div></div></div>' +
      '<div class="small" style="margin-top:8px"><div class="muted">Nhóm đang học</div><div>' + esc(gs || '—') + '</div></div>' +
      (h.ghi_chu ? '<div class="small" style="margin-top:8px"><div class="muted">Ghi chú</div><div style="white-space:pre-wrap">' + esc(h.ghi_chu) + '</div></div>' : '') +
      '</div>';

    var tabContent;
    if (tab === 'tien') {
      var pk = rows('GoiHoc').filter(function (g) { return g.hoc_sinh_id === h.id; })
        .sort(function (a, b) { return a.ngay_dong < b.ngay_dong ? 1 : a.ngay_dong > b.ngay_dong ? -1 : (a.created_at < b.created_at ? 1 : -1); });
      tabContent = pk.length ? pk.map(function (g) {
        return '<div class="hist" data-act="editPkg" data-id="' + esc(g.id) + '" style="cursor:pointer"><div class="when">' + fmtDate(g.ngay_dong) + '</div>' +
          '<div class="grow"><div style="font-weight:600">' + (g.so_buoi > 0 ? '+' : '') + g.so_buoi + ' buổi' +
          (g.loai === 'so_du_dau_ky' ? ' <span class="tag">Số dư đầu kỳ</span>' : ' · ' + money(g.so_tien)) + '</div>' +
          (g.ghi_chu ? '<div class="note">' + esc(g.ghi_chu) + '</div>' : '') + '</div><span class="chev">›</span></div>';
      }).join('') : '<p class="muted small">Chưa có lần nạp gói nào.</p>';
    } else if (tab === 'sap') {
      var up = mine.map(function (d) { return sessions[d.buoi_id]; }).filter(function (b) { return b.ngay >= t; }).sort(C.byTime);
      tabContent = up.length ? up.map(function (b) {
        return '<a class="hist" href="#/buoi/' + esc(b.id) + '" style="text-decoration:none;color:inherit"><div class="when">' + fmtDM(b.ngay) + ' ' + WD[C.weekday(b.ngay)].replace('Thứ ', 'T').replace('Chủ nhật', 'CN') + '</div>' +
          '<div class="grow"><div style="font-weight:600' + (b.trang_thai === 'huy' ? ';text-decoration:line-through' : '') + '">' + esc(b.gio_bat_dau) + '–' + esc(b.gio_ket_thuc) + ' · ' + esc(sessTitle(b)) + '</div>' +
          '<div class="note">' + esc(courtName(b.san_id)) + (b.trang_thai === 'huy' ? ' · Đã hủy' : '') + '</div></div></a>';
      }).join('') : '<p class="muted small">Không có buổi sắp tới.</p>';
    } else {
      var hist = mine.filter(function (d) {
        return sessions[d.buoi_id].trang_thai === 'da_diem_danh' && d.trang_thai !== 'chua';
      }).sort(function (a, b) { return C.byTime(sessions[b.buoi_id], sessions[a.buoi_id]); });
      tabContent = hist.length ? hist.map(function (d) {
        var b = sessions[d.buoi_id];
        return '<a class="hist" href="#/buoi/' + esc(b.id) + '" style="text-decoration:none;color:inherit"><div class="when">' + fmtDate(b.ngay) + '</div><div class="grow">' +
          (d.trang_thai === 'co_mat' ? '<span class="status-co">Có mặt</span>' : '<span class="status-vang">Vắng</span>') +
          (d.nhan_xet ? '<div class="note">' + esc(d.nhan_xet) + '</div>' : '') + '</div></a>';
      }).join('') : '<p class="muted small">Chưa có lịch sử điểm danh.</p>';
    }
    function tabBtn(k, label) {
      return '<button data-act="tab" data-v="' + k + '" class="' + (tab === k ? 'on' : '') + '">' + label + '</button>';
    }
    var body = (h.trang_thai === 'nghi' ? '<div class="notice warn">Học sinh này đã nghỉ học (đang ẩn khỏi danh sách chính).</div>' : '') +
      info +
      '<div class="card"><div class="tabs">' + tabBtn('dd', 'Điểm danh') + tabBtn('tien', 'Đóng tiền') + tabBtn('sap', 'Sắp tới') + '</div>' + tabContent + '</div>' +
      '<div class="btn-row"><a class="btn" href="#/hocsinh/' + esc(h.id) + '/sua">✏️ Sửa thông tin</a>' +
      (h.trang_thai === 'nghi' ? '<button class="btn" data-act="status" data-v="dang_hoc">↺ Học lại</button>' :
        '<button class="btn danger" data-act="status" data-v="nghi">Nghỉ học</button>') + '</div>';

    app.innerHTML = shell(esc(h.ho_ten), body, { back: true });
    state.acts.back = function () { goBack('#/hocsinh'); };
    state.acts.tab = function (el) { location.replace('#/hocsinh/' + h.id + '?tab=' + el.getAttribute('data-v')); };
    state.acts.nap = function () { packageModal(h, null); };
    state.acts.editPkg = function (el) { packageModal(h, byId('GoiHoc', el.getAttribute('data-id'))); };
    state.acts.link = function () { parentLinkModal(h); };
    state.acts.status = function (el) {
      var v = el.getAttribute('data-v');
      var p = v === 'nghi' ? confirmBox('Chuyển ' + h.ho_ten + ' sang “Nghỉ học”? Học sinh sẽ ẩn khỏi danh sách chính, lịch sử và doanh thu vẫn giữ nguyên.', 'Nghỉ học', true) : Promise.resolve(true);
      p.then(function (ok) {
        if (ok) mutate('setStudentStatus', { id: h.id, trang_thai: v }, v === 'nghi' ? 'Đã chuyển sang nghỉ học.' : 'Đã chuyển sang đang học.').then(function (r) { if (r) render(); });
      });
    };
  }

  function packageModal(h, pkg) {
    var m = pkg ? { loai: pkg.loai, so_buoi: pkg.so_buoi, so_tien: pkg.so_tien, ngay_dong: pkg.ngay_dong, ghi_chu: pkg.ghi_chu }
      : { loai: 'mua_goi', so_buoi: '', so_tien: '', ngay_dong: today(), ghi_chu: '' };
    function draw() {
      var presets = rows('GoiMau');
      return '<h3>' + (pkg ? 'Sửa lần nạp gói' : 'Nạp gói') + ' – ' + esc(h.ho_ten) + '</h3>' +
        '<div class="seg"><button data-act="loai" data-v="mua_goi" class="' + (m.loai === 'mua_goi' ? 'on' : '') + '">Mua gói</button>' +
        '<button data-act="loai" data-v="so_du_dau_ky" class="' + (m.loai === 'so_du_dau_ky' ? 'on' : '') + '">Số dư đầu kỳ</button></div>' +
        (m.loai === 'mua_goi' && presets.length ? '<div class="chips">' + presets.map(function (g) {
          return '<button class="chip' + (+m.so_buoi === +g.so_buoi && +m.so_tien === +g.so_tien ? ' on' : '') + '" data-act="preset" data-id="' + esc(g.id) + '">' + esc(g.ten) + ' · ' + moneyShort(g.so_tien) + '</button>';
        }).join('') + '</div>' : '') +
        (m.loai === 'so_du_dau_ky' ? '<p class="small muted" style="margin-top:-4px">Dùng cho học sinh đang học dở gói cũ trước khi dùng app. Không tính vào doanh thu. Nhập số âm nếu em đang nợ buổi.</p>' : '') +
        '<div class="two"><label class="f"><span>Số buổi</span><input type="number" inputmode="numeric" data-m="so_buoi" value="' + esc(m.so_buoi) + '"' + (m.loai === 'mua_goi' ? ' min="1"' : '') + '></label>' +
        (m.loai === 'mua_goi' ? '<label class="f"><span>Số tiền (đ)</span><input type="number" inputmode="numeric" data-m="so_tien" value="' + esc(m.so_tien) + '" min="0" step="1000"></label>' : '<div></div>') + '</div>' +
        (m.loai === 'mua_goi' ? '<p class="small muted" data-role="moneytxt" style="margin:-6px 0 10px">' + (m.so_tien !== '' ? '= ' + money(m.so_tien) : '') + '</p>' : '') +
        '<label class="f"><span>Ngày đóng</span><input type="date" data-m="ngay_dong" value="' + esc(m.ngay_dong) + '"></label>' +
        '<label class="f"><span>Ghi chú</span><input type="text" data-m="ghi_chu" value="' + esc(m.ghi_chu) + '" placeholder="VD: chuyển khoản"></label>' +
        '<div class="btn-row">' + (pkg ? '<button class="btn danger" data-act="del">Xóa</button>' : '<button class="btn" data-act="close">Thôi</button>') +
        '<button class="btn primary" data-act="save">Lưu</button></div>';
    }
    function bind(el) {
      el.querySelectorAll('[data-m]').forEach(function (inp) {
        inp.addEventListener('input', function () {
          m[inp.getAttribute('data-m')] = inp.value;
          if (inp.getAttribute('data-m') === 'so_tien') {
            var t = el.querySelector('[data-role=moneytxt]');
            if (t) t.textContent = inp.value !== '' ? '= ' + money(inp.value) : '';
          }
        });
      });
    }
    function redraw() { var md = state.modal.el.querySelector('.modal'); md.innerHTML = draw(); bind(md); }
    openModal(draw(), {
      close: closeModal,
      loai: function (el) { m.loai = el.getAttribute('data-v'); redraw(); },
      preset: function (el) {
        var g = byId('GoiMau', el.getAttribute('data-id'));
        if (g) { m.so_buoi = g.so_buoi; m.so_tien = g.so_tien; if (!m.ghi_chu) m.ghi_chu = ''; redraw(); }
      },
      save: function () {
        var sb = parseInt(m.so_buoi, 10);
        if (isNaN(sb)) return toast('Nhập số buổi.', true);
        if (m.loai === 'mua_goi' && sb <= 0) return toast('Số buổi phải lớn hơn 0.', true);
        if (m.loai === 'so_du_dau_ky' && sb === 0) return toast('Số dư đầu kỳ phải khác 0.', true);
        closeModal();
        mutate('savePackage', {
          id: pkg ? pkg.id : '', hoc_sinh_id: h.id, loai: m.loai, so_buoi: sb,
          so_tien: m.loai === 'mua_goi' ? (m.so_tien === '' ? 0 : m.so_tien) : 0, ngay_dong: m.ngay_dong, ghi_chu: m.ghi_chu
        }, pkg ? 'Đã sửa lần nạp gói.' : 'Đã nạp ' + sb + ' buổi.').then(function (r) { if (r) render(); });
      },
      del: function () {
        confirmBox('Xóa lần nạp gói này? Số dư và thống kê sẽ tự tính lại.', 'Xóa', true).then(function (ok) {
          if (ok) mutate('deletePackage', { id: pkg.id }, 'Đã xóa.').then(function (r) { if (r) render(); });
        });
      }
    }, function (back) { bind(back); });
  }

  function parentLinkModal(h) {
    function draw() {
      var hh = byId('HocSinh', h.id) || h;
      var link = parentLink(hh.ma_link);
      return '<h3>Link phụ huynh – ' + esc(hh.ho_ten) + '</h3>' +
        '<p class="small muted" style="margin-top:-6px">Phụ huynh mở link này để xem số buổi còn lại, lịch học, điểm danh và nhận xét. Không cần đăng nhập.</p>' +
        '<input type="text" readonly value="' + esc(link) + '" data-role="link" style="font-size:13px">' +
        (isDemo() ? '<p class="small notice warn" style="margin-top:8px">Chế độ dùng thử: link chỉ mở được trên chính máy này.</p>' : '') +
        '<div class="btn-row" style="margin-top:10px"><button class="btn primary" data-act="copy">Sao chép</button>' +
        (navigator.share ? '<button class="btn" data-act="share">Chia sẻ (Zalo…)</button>' : '') + '</div>' +
        '<div class="btn-row" style="margin-top:8px"><a class="btn" href="' + esc(link) + '" target="_blank" rel="noopener">Mở thử</a>' +
        '<button class="btn danger" data-act="regen">Tạo link mới</button></div>' +
        '<button class="btn block" data-act="close" style="margin-top:8px">Đóng</button>';
    }
    function link() { return state.modal.el.querySelector('[data-role=link]').value; }
    openModal(draw(), {
      close: closeModal,
      copy: function () {
        var v = link();
        var done = function () { toast('Đã sao chép link.'); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(v).then(done, fallback);
        else fallback();
        function fallback() {
          var inp = state.modal.el.querySelector('[data-role=link]');
          inp.select();
          try { document.execCommand('copy'); done(); } catch (e) { toast('Hãy giữ ngón tay lên ô link để sao chép.', true); }
        }
      },
      share: function () {
        navigator.share({ title: 'Thông tin học cầu lông – ' + h.ho_ten, text: 'Link xem số buổi còn lại và lịch học của ' + h.ho_ten + ':', url: link() }).catch(function () {});
      },
      regen: function () {
        var modalEl = state.modal;
        state.modal = null; // tạm tách để hộp xác nhận không đóng nhầm
        modalEl.el.style.display = 'none';
        confirmBox('Tạo link mới? Link cũ đã gửi sẽ KHÔNG mở được nữa.', 'Tạo link mới', true).then(function (ok) {
          modalEl.el.remove();
          if (!ok) return parentLinkModal(h);
          mutate('regenLink', { id: h.id }, 'Đã tạo link mới.').then(function () { parentLinkModal(h); });
        });
      }
    });
  }

  function viewStudentForm(id) {
    var h = id ? byId('HocSinh', id) : null;
    if (id && !h) return notFound('học sinh');
    var levels = S().trinh_do.slice();
    if (h && h.trinh_do && levels.indexOf(h.trinh_do) < 0) levels.push(h.trinh_do);
    var mine = {};
    if (h) rows('ThanhVienNhom').forEach(function (m) { if (m.hoc_sinh_id === h.id) mine[m.nhom_id] = true; });
    var groups = rows('Nhom').filter(function (g) { return g.trang_thai !== 'ngung' || mine[g.id]; }).sort(byName);
    var v = h || { ho_ten: '', sdt: '', nam_sinh: '', trinh_do: levels[0] || '', ghi_chu: '' };
    var body =
      '<label class="f"><span>Họ tên *</span><input type="text" name="ho_ten" value="' + esc(v.ho_ten) + '" autocomplete="off"></label>' +
      '<label class="f"><span>Số điện thoại (phụ huynh/học sinh)</span><input type="tel" name="sdt" value="' + esc(v.sdt) + '" inputmode="tel"></label>' +
      '<div class="two"><label class="f"><span>Năm sinh</span><input type="number" name="nam_sinh" inputmode="numeric" value="' + esc(v.nam_sinh) + '" placeholder="VD: 2014"></label>' +
      '<label class="f"><span>Trình độ</span><select name="trinh_do"><option value="">—</option>' + levels.map(function (l) {
        return '<option' + (l === v.trinh_do ? ' selected' : '') + '>' + esc(l) + '</option>';
      }).join('') + '</select></label></div>' +
      '<label class="f"><span>Ghi chú (sức khỏe, mục tiêu…)</span><textarea name="ghi_chu">' + esc(v.ghi_chu) + '</textarea></label>' +
      '<div class="card"><h2>Nhóm</h2>' + (groups.length ? groups.map(function (g) {
        return '<label class="check"><input type="checkbox" name="nhom" value="' + esc(g.id) + '"' + (mine[g.id] ? ' checked' : '') + '><span>' + esc(g.ten) + '</span></label>';
      }).join('') : '<p class="small muted">Chưa có nhóm. Có thể thêm sau trong Cài đặt → Nhóm.</p>') + '</div>' +
      '<button class="btn primary block" data-act="save">' + (h ? 'Lưu' : 'Thêm học sinh') + '</button>';
    app.innerHTML = shell(h ? 'Sửa học sinh' : 'Thêm học sinh', body, { back: true, nav: true });
    app.querySelectorAll('input,select,textarea').forEach(function (el) { el.addEventListener('input', function () { state.dirty = true; }); });
    state.acts.save = function () {
      var get = function (n) { return app.querySelector('[name=' + n + ']').value; };
      if (!get('ho_ten').trim()) return toast('Vui lòng nhập họ tên.', true);
      var nhom = Array.prototype.map.call(app.querySelectorAll('[name=nhom]:checked'), function (x) { return x.value; });
      mutate('saveStudent', {
        id: h ? h.id : '', ho_ten: get('ho_ten'), sdt: get('sdt'), nam_sinh: get('nam_sinh'), trinh_do: get('trinh_do'),
        ghi_chu: get('ghi_chu'), nhom_ids: nhom
      }, h ? 'Đã lưu.' : 'Đã thêm học sinh.').then(function (r) {
        if (!r) return;
        state.dirty = false;
        location.replace('#/hocsinh/' + r.id);
      });
    };
  }

  // =========================================================================
  // 6.7 THỐNG KÊ
  // =========================================================================
  function chartSvg(series, selected) {
    var W = 340, H = 170, pl = 4, pr = 4, pt = 20, pb = 22;
    var max = Math.max.apply(null, series.map(function (s) { return s.tong; }).concat([1]));
    var slot = (W - pl - pr) / series.length;
    var bw = Math.min(20, slot - 4);
    var ih = H - pt - pb;
    var out = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Biểu đồ thu theo tháng trong 12 tháng gần nhất">';
    out += '<line class="grid" x1="' + pl + '" x2="' + (W - pr) + '" y1="' + pt + '" y2="' + pt + '"/>';
    out += '<text x="' + pl + '" y="' + (pt - 6) + '">' + moneyShort(max) + '</text>';
    out += '<line class="axis" x1="' + pl + '" x2="' + (W - pr) + '" y1="' + (H - pb) + '" y2="' + (H - pb) + '"/>';
    series.forEach(function (s, i) {
      var x = pl + i * slot + (slot - bw) / 2;
      var h = s.tong > 0 ? Math.max(2, (s.tong / max) * ih) : 0;
      var y = H - pb - h, r = Math.min(4, h);
      var on = s.thang === selected;
      if (h > 0) {
        out += '<path class="bar' + (on ? '' : ' dim') + '" d="M' + x + ',' + (H - pb) + 'V' + (y + r) + 'Q' + x + ',' + y + ' ' + (x + r) + ',' + y +
          'H' + (x + bw - r) + 'Q' + (x + bw) + ',' + y + ' ' + (x + bw) + ',' + (y + r) + 'V' + (H - pb) + 'Z"/>';
      }
      if (on && s.tong > 0) out += '<text class="vlabel" text-anchor="middle" x="' + (x + bw / 2) + '" y="' + Math.max(12, y - 4) + '">' + moneyShort(s.tong) + '</text>';
      out += '<text text-anchor="middle" x="' + (x + bw / 2) + '" y="' + (H - 6) + '"' + (on ? ' style="font-weight:700;fill:#17211c"' : '') + '>T' + (+s.thang.slice(5)) + '</text>';
      out += '<rect class="hit" data-act="bar" data-m="' + s.thang + '" data-tip="' + esc(fmtMonth(s.thang) + ': ' + money(s.tong)) + '" x="' + (pl + i * slot) + '" y="0" width="' + slot + '" height="' + H + '"><title>' + esc(fmtMonth(s.thang) + ': ' + money(s.tong)) + '</title></rect>';
    });
    return out + '</svg>';
  }

  function viewStats(ymParam) {
    state.view.live = true;
    var cur = today().slice(0, 7);
    var ym = /^\d{4}-\d{2}$/.test(ymParam || '') ? ymParam : cur;
    var st = C.monthStats(D(), ym);
    var series = C.revenueByMonth(D(), ym > cur ? ym : cur, 12);
    var body =
      '<div class="weeknav"><button class="btn small" data-act="m" data-v="' + C.addMonths(ym, -1) + '">‹</button>' +
      '<div class="title">' + fmtMonth(ym) + '</div><button class="btn small" data-act="m" data-v="' + C.addMonths(ym, 1) + '">›</button></div>' +
      '<div class="tiles"><div class="tile hero"><div class="k">Tổng thu trong tháng</div><div class="v">' + money(st.tong_thu) + '</div>' +
      '<div class="k">' + st.so_lan_nap + ' lượt nạp gói (không tính số dư đầu kỳ)</div></div>' +
      '<div class="tile"><div class="v">' + st.so_buoi_day + '</div><div class="k">Buổi đã dạy</div></div>' +
      '<div class="tile"><div class="v">' + st.luot_co_mat + '</div><div class="k">Lượt có mặt</div></div></div>' +
      '<div class="card"><h2>Thu theo tháng (12 tháng)</h2><div class="chart">' + chartSvg(series, ym) + '</div>' +
      '<div class="chart-tip muted" data-role="tip">Chạm vào cột để xem tháng đó.</div></div>' +
      '<div class="card"><h2>Chi tiết nạp gói ' + fmtMonth(ym).toLowerCase() + '</h2>' + (st.nap.length ? st.nap.map(function (g) {
        return '<a class="hist" href="#/hocsinh/' + esc(g.hoc_sinh_id) + '?tab=tien" style="text-decoration:none;color:inherit"><div class="when">' + fmtDM(g.ngay_dong) + '</div>' +
          '<div class="grow"><div style="font-weight:600">' + esc(studentName(g.hoc_sinh_id)) + '</div><div class="note">' + g.so_buoi + ' buổi' + (g.ghi_chu ? ' · ' + esc(g.ghi_chu) : '') + '</div></div>' +
          '<div style="font-weight:650">' + money(g.so_tien) + '</div></a>';
      }).join('') : '<p class="muted small">Chưa có lượt nạp gói nào trong tháng.</p>') + '</div>';
    app.innerHTML = shell('Thống kê', body);
    state.acts.m = function (el) { location.hash = '#/thongke/' + el.getAttribute('data-v'); };
    state.acts.bar = function (el) { location.hash = '#/thongke/' + el.getAttribute('data-m'); };
    var tip = app.querySelector('[data-role=tip]');
    app.querySelectorAll('.chart .hit').forEach(function (r) {
      r.addEventListener('mouseenter', function () { tip.textContent = r.getAttribute('data-tip'); });
    });
  }

  // =========================================================================
  // 6.6 + 6.8 CÀI ĐẶT, NHÓM, SÂN
  // =========================================================================
  function viewSettings() {
    var s = S();
    var presets = rows('GoiMau').map(function (g) { return { ten: g.ten, so_buoi: g.so_buoi, so_tien: g.so_tien }; });
    var groups = rows('Nhom').slice().sort(function (a, b) { return (a.trang_thai === 'ngung') - (b.trang_thai === 'ngung') || byName(a, b); });
    var courts = rows('San').slice().sort(byName);

    function presetRows() {
      return presets.map(function (g, i) {
        return '<div style="padding:10px 0;border-bottom:1px solid var(--border)">' +
          '<div class="row" style="margin-bottom:6px"><input type="text" data-p="ten" data-i="' + i + '" value="' + esc(g.ten) + '" placeholder="Tên gói, vd: Gói 12 buổi" class="grow">' +
          '<button class="btn small" data-act="rmPreset" data-i="' + i + '" aria-label="Xóa gói mẫu">✕</button></div>' +
          '<div class="two"><input type="number" inputmode="numeric" data-p="so_buoi" data-i="' + i + '" value="' + esc(g.so_buoi) + '" placeholder="Số buổi">' +
          '<input type="number" inputmode="numeric" data-p="so_tien" data-i="' + i + '" value="' + esc(g.so_tien) + '" placeholder="Số tiền (đ)" step="1000"></div></div>';
      }).join('');
    }
    var body =
      '<div class="card"><h2>Nhóm</h2><div class="list" style="margin-bottom:8px">' + (groups.length ? groups.map(function (g) {
        var cnt = groupMembers(g.id).filter(function (h) { return h.trang_thai !== 'nghi'; }).length;
        return '<a class="item' + (g.trang_thai === 'ngung' ? ' dim' : '') + '" href="#/nhom/' + esc(g.id) + '"><div class="grow"><div class="t1">' + esc(g.ten) + (g.trang_thai === 'ngung' ? ' (ngừng)' : '') + '</div>' +
          '<div class="t2">' + cnt + ' học sinh' + (g.gio_bat_dau ? ' · ' + esc(g.gio_bat_dau) + '–' + esc(g.gio_ket_thuc) : '') + (g.san_mac_dinh ? ' · ' + esc(courtName(g.san_mac_dinh)) : '') + '</div></div><span class="chev">›</span></a>';
      }).join('') : '<div class="item muted">Chưa có nhóm.</div>') + '</div><a class="btn block" href="#/nhom/moi">+ Thêm nhóm</a></div>' +

      '<div class="card"><h2>Sân / địa điểm</h2><div class="list" style="margin-bottom:8px">' + (courts.length ? courts.map(function (c) {
        return '<a class="item" href="#/san/' + esc(c.id) + '"><div class="grow"><div class="t1">' + esc(c.ten) + '</div><div class="t2 ellipsis">' + esc(c.dia_chi || '—') + '</div></div><span class="chev">›</span></a>';
      }).join('') : '<div class="item muted">Chưa có sân.</div>') + '</div><a class="btn block" href="#/san/moi">+ Thêm sân</a></div>' +

      '<div class="card"><h2>Gói mẫu</h2><p class="small muted" style="margin-top:-6px">Tên gói · số buổi · số tiền (đ). Chọn nhanh khi nạp gói.</p>' +
      '<div data-role="presets">' + presetRows() + '</div><button class="linkbtn" data-act="addPreset">+ Thêm gói mẫu</button></div>' +

      '<div class="card"><h2>Cảnh báo & trình độ</h2>' +
      '<label class="f"><span>Cảnh báo “sắp hết buổi” khi còn ≤</span><input type="number" min="0" data-role="th" value="' + esc(s.nguong_canh_bao) + '"></label>' +
      '<label class="f"><span>Danh sách trình độ (mỗi dòng một mức)</span><textarea data-role="levels" rows="4">' + esc(s.trinh_do.join('\n')) + '</textarea></label>' +
      '<button class="btn primary block" data-act="saveSettings">Lưu gói mẫu, cảnh báo & trình độ</button></div>' +

      '<div class="card"><h2>Dữ liệu</h2>' +
      (D().sheet_url ? '<a class="btn block" href="' + esc(D().sheet_url) + '" target="_blank" rel="noopener">📄 Mở file Google Sheets</a>' : '<p class="small muted">Chế độ dùng thử không có file Google Sheets.</p>') +
      '<button class="btn block" data-act="reload" style="margin-top:8px">↻ Tải lại dữ liệu</button></div>' +

      '<div class="card"><h2>Tài khoản</h2>' +
      (isDemo() ? '<p class="small">Bạn đang ở chế độ dùng thử.</p><div class="btn-row"><button class="btn" data-act="resetDemo">Làm mới dữ liệu mẫu</button>' +
        '<button class="btn danger" data-act="exitDemo">Thoát dùng thử</button></div>' :
        '<p class="small muted">Đăng nhập: ' + esc(localStorage.getItem(LS.email) || s.email_giao_vien) + '</p>' +
        '<button class="btn block" data-act="code">📱 Đăng nhập máy khác bằng mã</button>' +
        '<div class="btn-row" style="margin-top:8px"><button class="btn" data-act="logout">Đăng xuất</button>' +
        '<button class="btn danger" data-act="logoutAll">Đăng xuất mọi thiết bị</button></div>') + '</div>' +
      '<p class="center small muted">Lớp Cầu Lông · phiên bản 1.0</p>';

    app.innerHTML = shell('Cài đặt', body);
    function bindPresets() {
      app.querySelectorAll('[data-p]').forEach(function (el) {
        el.addEventListener('input', function () { presets[+el.getAttribute('data-i')][el.getAttribute('data-p')] = el.value; state.dirty = true; });
      });
    }
    function drawPresets() { app.querySelector('[data-role=presets]').innerHTML = presetRows(); bindPresets(); }
    bindPresets();
    app.querySelectorAll('[data-role=th],[data-role=levels]').forEach(function (el) { el.addEventListener('input', function () { state.dirty = true; }); });
    state.acts.addPreset = function () { presets.push({ ten: '', so_buoi: '', so_tien: '' }); drawPresets(); state.dirty = true; };
    state.acts.rmPreset = function (el) { presets.splice(+el.getAttribute('data-i'), 1); drawPresets(); state.dirty = true; };
    state.acts.saveSettings = function () {
      var levels = app.querySelector('[data-role=levels]').value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
      mutate('saveSettings', { nguong_canh_bao: app.querySelector('[data-role=th]').value, trinh_do: levels, goi_mau: presets }, 'Đã lưu cài đặt.')
        .then(function (r) { if (r) { state.dirty = false; render(); } });
    };
    state.acts.reload = function () { state.data = null; render(); };
    state.acts.resetDemo = function () {
      confirmBox('Xóa dữ liệu thử hiện tại và tạo lại dữ liệu mẫu?', 'Làm mới', true).then(function (ok) {
        if (!ok) return;
        window.DemoAPI.reset();
        state.data = null;
        location.hash = '#/lich';
      });
    };
    state.acts.exitDemo = function () {
      localStorage.removeItem(LS.demo);
      state.data = null;
      location.hash = '#/dangnhap';
    };
    state.acts.code = function () {
      busy(true);
      call('createLoginCode').then(function (j) {
        busy(false);
        openModal('<h3>Mã đăng nhập máy khác</h3><p class="small muted">Trên máy mới (vd. app ở màn hình chính iPhone), chọn “Đăng nhập bằng mã” và nhập:</p>' +
          '<div style="font-size:34px;font-weight:800;letter-spacing:6px;text-align:center;margin:14px 0;font-family:monospace">' + esc(j.result.code) + '</div>' +
          '<p class="small muted center">Mã dùng được 1 lần, hết hạn sau ' + j.result.minutes + ' phút.</p><button class="btn block" data-act="close">Đóng</button>', { close: closeModal });
      }).catch(function (e) { busy(false); if (e.code !== 'AUTH') toast(e.message, true); });
    };
    state.acts.logout = function () {
      confirmBox('Đăng xuất khỏi máy này?', 'Đăng xuất').then(function (ok) {
        if (!ok) return;
        call('logout').catch(function () {});
        clearTeacher();
        location.hash = '#/dangnhap';
      });
    };
    state.acts.logoutAll = function () {
      confirmBox('Đăng xuất trên TẤT CẢ thiết bị (kể cả máy này)? Mọi máy sẽ phải đăng nhập lại.', 'Đăng xuất tất cả', true).then(function (ok) {
        if (!ok) return;
        busy(true);
        call('logoutAll').then(function () {
          busy(false);
          clearTeacher();
          toast('Đã đăng xuất mọi thiết bị.');
          location.hash = '#/dangnhap';
        }).catch(function (e) { busy(false); if (e.code !== 'AUTH') toast(e.message, true); });
      });
    };
  }

  function viewGroupForm(id) {
    var g = id ? byId('Nhom', id) : null;
    if (id && !g) return notFound('nhóm');
    var mem = {};
    if (g) rows('ThanhVienNhom').forEach(function (m) { if (m.nhom_id === g.id) mem[m.hoc_sinh_id] = true; });
    var studs = rows('HocSinh').filter(function (h) { return h.trang_thai !== 'nghi' || mem[h.id]; }).sort(byName);
    var courts = rows('San').slice().sort(byName);
    var v = g || { ten: '', san_mac_dinh: '', gio_bat_dau: '', gio_ket_thuc: '', trang_thai: 'hoat_dong' };
    var tt = v.trang_thai;
    var body =
      '<label class="f"><span>Tên nhóm *</span><input type="text" name="ten" value="' + esc(v.ten) + '" placeholder="VD: Nhóm tối T3-T5"></label>' +
      '<label class="f"><span>Sân mặc định</span><select name="san"><option value="">— Không —</option>' + courts.map(function (c) {
        return '<option value="' + esc(c.id) + '"' + (c.id === v.san_mac_dinh ? ' selected' : '') + '>' + esc(c.ten) + '</option>';
      }).join('') + '</select></label>' +
      '<div class="two"><label class="f"><span>Giờ bắt đầu mặc định</span><input type="time" name="gs" value="' + esc(v.gio_bat_dau) + '"></label>' +
      '<label class="f"><span>Giờ kết thúc</span><input type="time" name="ge" value="' + esc(v.gio_ket_thuc) + '"></label></div>' +
      '<div class="seg"><button data-act="tt" data-v="hoat_dong" class="' + (tt !== 'ngung' ? 'on' : '') + '">Hoạt động</button>' +
      '<button data-act="tt" data-v="ngung" class="' + (tt === 'ngung' ? 'on' : '') + '">Ngừng</button></div>' +
      '<div class="card"><h2>Thành viên (<span data-role="cnt">0</span>)</h2>' +
      (studs.length ? '<input type="search" data-role="q" placeholder="Tìm tên…" style="margin-bottom:6px">' + studs.map(function (h) {
        return '<label class="check" data-name="' + esc(h.ho_ten.toLowerCase()) + '"><input type="checkbox" name="mem" value="' + esc(h.id) + '"' + (mem[h.id] ? ' checked' : '') + '>' +
          '<span class="grow">' + esc(h.ho_ten) + (h.trang_thai === 'nghi' ? ' <span class="small muted">(đã nghỉ)</span>' : '') + '</span></label>';
      }).join('') : '<p class="small muted">Chưa có học sinh.</p>') + '</div>' +
      '<p class="small muted">Thay đổi thành viên chỉ áp dụng cho buổi tạo sau này; các buổi đã tạo giữ nguyên danh sách.</p>' +
      '<button class="btn primary block" data-act="save">' + (g ? 'Lưu nhóm' : 'Tạo nhóm') + '</button>';
    app.innerHTML = shell(g ? 'Sửa nhóm' : 'Thêm nhóm', body, { back: true });
    function count() { app.querySelector('[data-role=cnt]').textContent = app.querySelectorAll('[name=mem]:checked').length; }
    count();
    app.querySelectorAll('input,select').forEach(function (el) { el.addEventListener('input', function () { state.dirty = true; }); el.addEventListener('change', count); });
    var qi = app.querySelector('[data-role=q]');
    if (qi) qi.addEventListener('input', function () {
      var s = qi.value.trim().toLowerCase();
      app.querySelectorAll('label.check').forEach(function (l) { l.classList.toggle('hidden', !!s && l.getAttribute('data-name').indexOf(s) < 0); });
    });
    state.acts.back = function () { goBack('#/caidat'); };
    state.acts.tt = function (el) {
      tt = el.getAttribute('data-v');
      app.querySelectorAll('[data-act=tt]').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-v') === tt); });
      state.dirty = true;
    };
    state.acts.save = function () {
      var get = function (n) { return app.querySelector('[name=' + n + ']').value; };
      if (!get('ten').trim()) return toast('Vui lòng nhập tên nhóm.', true);
      if ((get('gs') || get('ge')) && !(get('gs') && get('ge') && get('gs') < get('ge'))) return toast('Giờ mặc định chưa hợp lệ.', true);
      mutate('saveGroup', {
        id: g ? g.id : '', ten: get('ten'), san_mac_dinh: get('san'), gio_bat_dau: get('gs'), gio_ket_thuc: get('ge'), trang_thai: tt,
        member_ids: Array.prototype.map.call(app.querySelectorAll('[name=mem]:checked'), function (x) { return x.value; })
      }, 'Đã lưu nhóm.').then(function (r) {
        if (!r) return;
        state.dirty = false;
        location.hash = '#/caidat';
      });
    };
  }

  function viewCourtForm(id) {
    var c = id ? byId('San', id) : null;
    if (id && !c) return notFound('sân');
    var v = c || { ten: '', dia_chi: '', link_ban_do: '' };
    var body =
      '<label class="f"><span>Tên sân *</span><input type="text" name="ten" value="' + esc(v.ten) + '" placeholder="VD: Sân Cầu Giấy"></label>' +
      '<label class="f"><span>Địa chỉ</span><input type="text" name="dia_chi" value="' + esc(v.dia_chi) + '"></label>' +
      '<label class="f"><span>Link Google Maps (tùy chọn)</span><input type="text" name="link" value="' + esc(v.link_ban_do) + '" placeholder="https://maps.app.goo.gl/…" inputmode="url"></label>' +
      '<button class="btn primary block" data-act="save">' + (c ? 'Lưu' : 'Thêm sân') + '</button>' +
      (c ? '<div class="spacer"></div><button class="btn danger block" data-act="del">Xóa sân</button>' : '');
    app.innerHTML = shell(c ? 'Sửa sân' : 'Thêm sân', body, { back: true });
    app.querySelectorAll('input').forEach(function (el) { el.addEventListener('input', function () { state.dirty = true; }); });
    state.acts.back = function () { goBack('#/caidat'); };
    state.acts.save = function () {
      var get = function (n) { return app.querySelector('[name=' + n + ']').value; };
      if (!get('ten').trim()) return toast('Vui lòng nhập tên sân.', true);
      mutate('saveCourt', { id: c ? c.id : '', ten: get('ten'), dia_chi: get('dia_chi'), link_ban_do: get('link').trim() }, 'Đã lưu sân.').then(function (r) {
        if (r) { state.dirty = false; location.hash = '#/caidat'; }
      });
    };
    state.acts.del = function () {
      confirmBox('Xóa sân “' + c.ten + '”?', 'Xóa', true).then(function (ok) {
        if (ok) mutate('deleteCourt', { id: c.id }, 'Đã xóa sân.').then(function (r) { if (r) { state.dirty = false; location.hash = '#/caidat'; } });
      });
    };
  }

  // =========================================================================
  // ĐĂNG NHẬP
  // =========================================================================
  function viewLogin() {
    if (loggedIn()) return location.replace('#/lich');
    var configured = !!(CFG.API_URL && CFG.GOOGLE_CLIENT_ID);
    var html = '<div class="login"><img class="logo" src="icons/icon-192.png" alt=""><h1>Lớp Cầu Lông</h1>' +
      '<p class="lead">Quản lý buổi học, lịch học và điểm danh</p>' +
      (configured ? '<div class="card"><h2 class="center">Giáo viên đăng nhập</h2><div class="gbtn" id="gbtn"><span class="spin"></span></div>' +
        '<p class="small muted center" data-role="gmsg"></p>' +
        '<button class="linkbtn" style="width:100%" data-act="code">Không mở được cửa sổ Google? Đăng nhập bằng mã</button></div>' :
        '<div class="notice warn">Ứng dụng chưa được kết nối máy chủ (Google Sheets). Làm theo HUONG_DAN.md để điền <b>API_URL</b> và <b>GOOGLE_CLIENT_ID</b> trong <code>js/config.js</code>.</div>') +
      '<button class="btn block" data-act="demo">▶ Dùng thử với dữ liệu mẫu</button>' +
      '<div class="or">— Phụ huynh / học sinh —</div>' +
      '<div class="card"><label class="f" style="margin-bottom:8px"><span>Dán link giáo viên đã gửi</span><input type="text" data-role="plink" placeholder="https://…#/hs/…"></label>' +
      '<button class="btn block" data-act="parent">Xem thông tin học sinh</button></div></div>';
    app.innerHTML = html;
    state.acts.demo = function () {
      localStorage.setItem(LS.demo, '1');
      localStorage.removeItem(LS.parent);
      window.DemoAPI.ensure();
      state.data = null;
      location.hash = '#/lich';
    };
    state.acts.parent = function () {
      var v = app.querySelector('[data-role=plink]').value.trim();
      var m = /#\/hs\/([A-Za-z0-9]{32,})/.exec(v) || /^([A-Za-z0-9]{32,})$/.exec(v);
      if (!m) return toast('Link không đúng. Hãy dán nguyên link giáo viên gửi.', true);
      location.hash = '#/hs/' + m[1];
    };
    state.acts.code = function () {
      openModal('<h3>Đăng nhập bằng mã</h3><p class="small muted">Trên máy đã đăng nhập: Cài đặt → “Đăng nhập máy khác bằng mã”, rồi nhập mã 8 ký tự vào đây.</p>' +
        '<input type="text" data-role="c" autocapitalize="characters" autocomplete="one-time-code" placeholder="VD: K7M2QX9P" style="text-transform:uppercase;letter-spacing:3px;font-size:20px;text-align:center">' +
        '<div class="btn-row" style="margin-top:12px"><button class="btn" data-act="x">Thôi</button><button class="btn primary" data-act="ok">Đăng nhập</button></div>', {
        x: closeModal,
        ok: function () {
          var code = state.modal.el.querySelector('[data-role=c]').value;
          closeModal();
          busy(true);
          call('loginWithCode', { code: code }).then(function (j) {
            busy(false);
            onLoggedIn(j);
          }).catch(function (e) { busy(false); toast(e.message, true); });
        }
      });
    };
    if (configured) initGoogle();
  }

  function onLoggedIn(j) {
    state.token = j.sessionToken;
    localStorage.setItem(LS.token, j.sessionToken);
    localStorage.setItem(LS.email, j.email || '');
    localStorage.removeItem(LS.demo);
    localStorage.removeItem(LS.parent);
    state.data = null;
    toast('Đăng nhập thành công.');
    location.replace('#/lich');
  }

  function initGoogle() {
    function ready() {
      var el = document.getElementById('gbtn');
      if (!el) return;
      try {
        google.accounts.id.initialize({
          client_id: CFG.GOOGLE_CLIENT_ID,
          callback: function (resp) {
            busy(true);
            call('login', {}, { idToken: resp.credential }).then(function (j) {
              busy(false);
              onLoggedIn(j);
            }).catch(function (e) { busy(false); toast(e.message, true); });
          },
          auto_select: false,
          cancel_on_tap_outside: true,
          use_fedcm_for_button: true
        });
        el.innerHTML = '';
        google.accounts.id.renderButton(el, { theme: 'outline', size: 'large', text: 'signin_with', shape: 'pill', locale: 'vi', width: 280 });
      } catch (e) {
        el.innerHTML = '';
        var msg = document.querySelector('[data-role=gmsg]');
        if (msg) msg.textContent = 'Không tải được nút đăng nhập Google. Kiểm tra mạng hoặc Client ID.';
      }
    }
    if (window.google && google.accounts && google.accounts.id) return ready();
    var s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = ready;
    s.onerror = function () {
      var msg = document.querySelector('[data-role=gmsg]');
      if (msg) msg.textContent = 'Không tải được Google Sign-In. Kiểm tra mạng.';
      var el = document.getElementById('gbtn');
      if (el) el.innerHTML = '';
    };
    document.head.appendChild(s);
  }

  // =========================================================================
  // 7. TRANG PHỤ HUYNH
  // =========================================================================
  function viewParent(ma) {
    // Chỉ nhớ link trên máy phụ huynh (máy giáo viên bấm "Mở thử" thì không lưu).
    if (!loggedIn()) localStorage.setItem(LS.parent, ma);
    // iPhone: để "Thêm vào MH chính" lưu đúng link của học sinh (thay vì trang gốc).
    if (isIOS()) { var ml = document.querySelector('link[rel=manifest]'); if (ml) ml.remove(); }
    app.innerHTML = '<div class="loading"><span class="spin"></span><p>Đang tải…</p></div>';
    state.acts.reload = function () { viewParent(ma); };
    call('parentView', { ma_link: ma }).then(function (j) {
      if (parseHash().parts[1] !== ma) return; // đã chuyển trang khác
      renderParent(j.data, ma);
    }).catch(function (e) {
      if (e.code === 'NOT_FOUND' && localStorage.getItem(LS.parent) === ma) localStorage.removeItem(LS.parent);
      app.innerHTML = '<div class="login"><img class="logo" src="icons/icon-192.png" alt=""><h1>Không mở được</h1>' +
        '<p class="lead">' + esc(e.message) + '</p>' +
        (e.code === 'NOT_FOUND' ? '<p class="center small muted">Hãy xin giáo viên link mới.</p>' : '<button class="btn primary block" data-act="reload">Thử lại</button>') +
        '<div class="spacer"></div><a class="btn block" href="#/dangnhap">Về trang đầu</a></div>';
    });
  }

  function renderParent(v, ma) {
    var lv = v.muc;
    var big = lv === 'debt' ? 'Đang nợ ' + (-v.so_du) + ' buổi' : lv === 'zero' ? 'Đã hết buổi – vui lòng gia hạn gói' : lv === 'low' ? 'Sắp hết buổi' : 'buổi còn lại';
    var upcoming = v.sap_toi.length ? v.sap_toi.map(function (b) {
      return '<div class="hist"><div class="when">' + WD[C.weekday(b.ngay)] + '<div class="small muted">' + fmtDate(b.ngay) + '</div></div><div class="grow">' +
        '<div style="font-weight:650' + (b.huy ? ';text-decoration:line-through' : '') + '">' + esc(b.gio_bat_dau) + '–' + esc(b.gio_ket_thuc) + ' · ' + esc(b.ten_nhom) + '</div>' +
        (b.huy ? '<span class="pill gray">Đã hủy</span>' : '') +
        (b.san ? '<div class="note">📍 ' + esc(b.san.ten) + (b.san.dia_chi ? ' – ' + esc(b.san.dia_chi) : '') +
          (b.san.link_ban_do ? ' · <a href="' + esc(b.san.link_ban_do) + '" target="_blank" rel="noopener">Bản đồ</a>' : '') + '</div>' : '') +
        '</div></div>';
    }).join('') : '<p class="muted small">Chưa có lịch sắp tới.</p>';
    var history = v.lich_su.length ? v.lich_su.map(function (d) {
      return '<div class="hist"><div class="when">' + fmtDate(d.ngay) + '</div><div class="grow">' +
        (d.trang_thai === 'co_mat' ? '<span class="status-co">Có mặt</span>' : '<span class="status-vang">Vắng</span>') +
        (d.nhan_xet ? '<div class="note">💬 ' + esc(d.nhan_xet) + '</div>' : '') + '</div></div>';
    }).join('') : '<p class="muted small">Chưa có buổi nào được điểm danh.</p>';
    var pays = v.dong_tien.length ? v.dong_tien.map(function (g) {
      return '<div class="hist"><div class="when">' + fmtDate(g.ngay_dong) + '</div><div class="grow">' +
        (g.loai === 'so_du_dau_ky' ? 'Số dư đầu kỳ: ' + g.so_buoi + ' buổi' : g.so_buoi + ' buổi') + '</div>' +
        '<div style="font-weight:650">' + (g.loai === 'so_du_dau_ky' ? '' : money(g.so_tien)) + '</div></div>';
    }).join('') : '<p class="muted small">Chưa có.</p>';
    var install = isStandalone() ? '' :
      '<div class="notice small">📲 <b>Mở nhanh lần sau:</b> ' + (isIOS() ? 'bấm nút Chia sẻ <b>⎋</b> của Safari → <b>Thêm vào MH chính</b>.' :
        'bấm menu <b>⋮</b> của Chrome → <b>Thêm vào màn hình chính</b>.') + '</div>';

    app.innerHTML = (isDemo() ? '<div class="demo-flag">Dữ liệu mẫu (dùng thử)</div>' : '') +
      '<div class="parent-head"><div class="n">' + esc(v.ho_ten) + '</div><div class="g">' + esc(v.nhom.length ? v.nhom.join(', ') : 'Học kèm') + '</div></div>' +
      '<main class="no-nav">' +
      '<div class="bigbal ' + (lv === 'ok' ? '' : lv) + '"><div class="num">' + (lv === 'debt' ? -v.so_du : v.so_du) + '</div><div class="lbl">' + big + '</div></div>' +
      '<div class="card"><h2>Lịch sắp tới</h2>' + upcoming + '</div>' +
      '<div class="card"><h2>Lịch sử điểm danh & nhận xét</h2>' + history + '</div>' +
      '<div class="card"><h2>Lịch sử đóng tiền</h2>' + pays + '</div>' +
      install +
      '<button class="btn block" data-act="reload">↻ Cập nhật</button>' +
      '<p class="center small muted">Cập nhật lúc ' + new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) + '</p></main>';
  }

  // =========================================================================
  // Khởi động
  // =========================================================================
  function boot() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    }
    if (state.token && !isDemo()) {
      try {
        var cached = JSON.parse(localStorage.getItem(LS.cache) || 'null');
        if (cached) setData(cached, true);
      } catch (e) { /* bỏ qua */ }
    }
    render();
    if (loggedIn() && state.data) loadData(); // làm mới ngầm dữ liệu đã lưu
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && loggedIn() && state.data && Date.now() - state.lastFetch > 60000 && !state.dirty) loadData();
    });
  }

  window.__app = { state: state, render: render }; // để kiểm thử
  boot();
})();
