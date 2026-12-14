/**
 * Core.gs — LOGIC DÙNG CHUNG của app quản lý lớp cầu lông.
 *
 * Cùng một nội dung file này được dùng ở 2 nơi:
 *   - Google Apps Script (file Core.gs)  → máy chủ thật.
 *   - Trình duyệt (web/js/core.js)       → tính số dư, thống kê, và chế độ "Dùng thử".
 * Nếu sửa file này, hãy chép lại y nguyên sang chỗ còn lại.
 *
 * Không dùng import/export để dán thẳng được vào Apps Script.
 */
var BCore = (function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // Cấu trúc dữ liệu: mỗi bảng là một tab trong Google Sheets.
  // ---------------------------------------------------------------------------
  var SCHEMA = {
    HocSinh: ['id', 'ho_ten', 'sdt', 'nam_sinh', 'trinh_do', 'ghi_chu', 'trang_thai', 'ma_link', 'created_at'],
    Nhom: ['id', 'ten', 'san_mac_dinh', 'gio_bat_dau', 'gio_ket_thuc', 'trang_thai', 'created_at'],
    ThanhVienNhom: ['id', 'nhom_id', 'hoc_sinh_id', 'created_at'],
    San: ['id', 'ten', 'dia_chi', 'link_ban_do', 'created_at'],
    BuoiHoc: ['id', 'ngay', 'gio_bat_dau', 'gio_ket_thuc', 'loai', 'nhom_id', 'san_id', 'trang_thai', 'ghi_chu', 'created_at'],
    DiemDanh: ['id', 'buoi_id', 'hoc_sinh_id', 'trang_thai', 'nhan_xet', 'created_at'],
    GoiHoc: ['id', 'hoc_sinh_id', 'ngay_dong', 'so_buoi', 'so_tien', 'loai', 'ghi_chu', 'created_at'],
    GoiMau: ['id', 'ten', 'so_buoi', 'so_tien', 'created_at'],
    CaiDat: ['khoa', 'gia_tri']
  };
  var NUMBER_FIELDS = { so_buoi: true, so_tien: true };
  var DATE_FIELDS = { ngay: true, ngay_dong: true };
  var TIME_FIELDS = { gio_bat_dau: true, gio_ket_thuc: true };

  var DEFAULT_LEVELS = ['Mới học', 'Cơ bản', 'Trung bình', 'Nâng cao'];
  var DEFAULT_THRESHOLD = 2;

  function keyOf(table) { return table === 'CaiDat' ? 'khoa' : 'id'; }

  // ---------------------------------------------------------------------------
  // Ngày giờ: luôn xử lý ngày dạng chuỗi 'yyyy-mm-dd' (không dùng new Date('yyyy-mm-dd')
  // vì trình duyệt hiểu đó là giờ UTC).
  // ---------------------------------------------------------------------------
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function isDate(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var y = +s.slice(0, 4), m = +s.slice(5, 7), d = +s.slice(8, 10);
    var dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }
  function isTime(s) { return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s); }
  function toUTC(s) { return Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)); }
  function fromUTC(ms) {
    var d = new Date(ms);
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }
  function addDays(s, n) { return fromUTC(toUTC(s) + n * 86400000); }
  /** 0 = Thứ 2 … 6 = Chủ nhật */
  function weekday(s) { return (new Date(toUTC(s)).getUTCDay() + 6) % 7; }
  function mondayOf(s) { return addDays(s, -weekday(s)); }
  function addMonths(ym, n) {
    var y = +ym.slice(0, 4), m = +ym.slice(5, 7) - 1 + n;
    y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
    return y + '-' + pad2(m + 1);
  }

  // ---------------------------------------------------------------------------
  // Tiện ích
  // ---------------------------------------------------------------------------
  function fail(msg) { throw new Error(msg); }
  function str(v) { return v === null || v === undefined ? '' : String(v).trim(); }
  function toInt(v) {
    if (typeof v === 'number') return v;
    var s = str(v).replace(/[.,\s]/g, '');
    if (!/^-?\d+$/.test(s)) return NaN;
    return parseInt(s, 10);
  }
  function indexBy(arr, key) {
    var m = {};
    for (var i = 0; i < arr.length; i++) m[arr[i][key]] = arr[i];
    return m;
  }
  function byTime(a, b) {
    return (a.ngay + ' ' + a.gio_bat_dau) < (b.ngay + ' ' + b.gio_bat_dau) ? -1 :
      (a.ngay + ' ' + a.gio_bat_dau) > (b.ngay + ' ' + b.gio_bat_dau) ? 1 : 0;
  }
  function uniq(arr) {
    var seen = {}, out = [];
    for (var i = 0; i < arr.length; i++) {
      var v = str(arr[i]);
      if (v && !seen[v]) { seen[v] = true; out.push(v); }
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Đọc toàn bộ dữ liệu (snapshot) và cài đặt
  // ---------------------------------------------------------------------------
  function snapshot(db) {
    var data = {};
    Object.keys(SCHEMA).forEach(function (t) { data[t] = db.all(t); });
    data.settings = settingsOf(data);
    return data;
  }

  function settingsOf(data) {
    var kv = {};
    (data.CaiDat || []).forEach(function (r) { kv[r.khoa] = r.gia_tri; });
    var levels = DEFAULT_LEVELS;
    try {
      var parsed = JSON.parse(kv.trinh_do || 'null');
      if (Array.isArray(parsed) && parsed.length) levels = parsed.map(String);
    } catch (e) { /* giữ mặc định */ }
    var th = toInt(kv.nguong_canh_bao);
    return {
      email_giao_vien: str(kv.email_giao_vien),
      nguong_canh_bao: isNaN(th) ? DEFAULT_THRESHOLD : th,
      trinh_do: levels
    };
  }

  // ---------------------------------------------------------------------------
  // QUY TẮC SỐ BUỔI (mục 5 của spec)
  // so_du = tổng so_buoi các gói − số lượt "có mặt" ở các buổi không bị hủy
  // ---------------------------------------------------------------------------
  function balances(data) {
    var bal = {};
    (data.HocSinh || []).forEach(function (h) { bal[h.id] = 0; });
    (data.GoiHoc || []).forEach(function (g) {
      bal[g.hoc_sinh_id] = (bal[g.hoc_sinh_id] || 0) + (Number(g.so_buoi) || 0);
    });
    var cancelled = {};
    (data.BuoiHoc || []).forEach(function (b) { if (b.trang_thai === 'huy') cancelled[b.id] = true; });
    (data.DiemDanh || []).forEach(function (d) {
      if (d.trang_thai === 'co_mat' && !cancelled[d.buoi_id]) {
        bal[d.hoc_sinh_id] = (bal[d.hoc_sinh_id] || 0) - 1;
      }
    });
    return bal;
  }

  /** 'ok' | 'low' (sắp hết) | 'zero' (hết) | 'debt' (nợ) */
  function level(balance, threshold) {
    if (balance < 0) return 'debt';
    if (balance === 0) return 'zero';
    if (balance <= threshold) return 'low';
    return 'ok';
  }
  function levelText(balance, threshold) {
    var lv = level(balance, threshold);
    if (lv === 'debt') return 'Nợ ' + (-balance) + ' buổi';
    if (lv === 'zero') return 'Hết buổi';
    if (lv === 'low') return 'Sắp hết buổi';
    return '';
  }

  // ---------------------------------------------------------------------------
  // THỐNG KÊ (mục 6.7)
  // ---------------------------------------------------------------------------
  function monthStats(data, ym) {
    var nap = (data.GoiHoc || []).filter(function (g) {
      return g.loai === 'mua_goi' && str(g.ngay_dong).slice(0, 7) === ym;
    }).sort(function (a, b) { return a.ngay_dong < b.ngay_dong ? 1 : a.ngay_dong > b.ngay_dong ? -1 : 0; });
    var tong = 0;
    nap.forEach(function (g) { tong += Number(g.so_tien) || 0; });
    var taught = {};
    var soBuoi = 0;
    (data.BuoiHoc || []).forEach(function (b) {
      if (b.trang_thai === 'da_diem_danh' && str(b.ngay).slice(0, 7) === ym) { taught[b.id] = true; soBuoi++; }
    });
    var luot = 0;
    (data.DiemDanh || []).forEach(function (d) { if (taught[d.buoi_id] && d.trang_thai === 'co_mat') luot++; });
    return { thang: ym, tong_thu: tong, so_lan_nap: nap.length, nap: nap, so_buoi_day: soBuoi, luot_co_mat: luot };
  }

  function revenueByMonth(data, endYm, n) {
    var out = [];
    var sums = {};
    (data.GoiHoc || []).forEach(function (g) {
      if (g.loai !== 'mua_goi') return;
      var k = str(g.ngay_dong).slice(0, 7);
      sums[k] = (sums[k] || 0) + (Number(g.so_tien) || 0);
    });
    for (var i = n - 1; i >= 0; i--) {
      var ym = addMonths(endYm, -i);
      out.push({ thang: ym, tong: sums[ym] || 0 });
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // TRANG PHỤ HUYNH (mục 7) — chỉ trả dữ liệu của đúng một học sinh.
  // Không trả SĐT, ghi chú chung, hay bất kỳ HS nào khác.
  // ---------------------------------------------------------------------------
  function parentView(data, maLink, today) {
    maLink = str(maLink);
    if (maLink.length < 32) return null;
    var hs = null;
    (data.HocSinh || []).forEach(function (h) { if (h.ma_link === maLink) hs = h; });
    if (!hs) return null;
    var settings = settingsOf(data);
    var bal = balances(data)[hs.id] || 0;
    var groups = indexBy(data.Nhom || [], 'id');
    var courts = indexBy(data.San || [], 'id');
    var sessions = indexBy(data.BuoiHoc || [], 'id');

    var groupNames = (data.ThanhVienNhom || []).filter(function (m) {
      return m.hoc_sinh_id === hs.id && groups[m.nhom_id] && groups[m.nhom_id].trang_thai !== 'ngung';
    }).map(function (m) { return groups[m.nhom_id].ten; });

    function courtInfo(id) {
      var c = courts[id];
      return c ? { ten: c.ten, dia_chi: c.dia_chi, link_ban_do: c.link_ban_do } : null;
    }
    var mine = (data.DiemDanh || []).filter(function (d) { return d.hoc_sinh_id === hs.id && sessions[d.buoi_id]; });

    var upcoming = mine.map(function (d) { return sessions[d.buoi_id]; })
      .filter(function (b) { return b.ngay >= today; })
      .sort(byTime)
      .map(function (b) {
        return {
          ngay: b.ngay, gio_bat_dau: b.gio_bat_dau, gio_ket_thuc: b.gio_ket_thuc, loai: b.loai,
          ten_nhom: b.loai === 'nhom' && groups[b.nhom_id] ? groups[b.nhom_id].ten : 'Học kèm 1-1',
          san: courtInfo(b.san_id), huy: b.trang_thai === 'huy'
        };
      });

    var history = mine.filter(function (d) {
      var b = sessions[d.buoi_id];
      return b.trang_thai === 'da_diem_danh' && (d.trang_thai === 'co_mat' || d.trang_thai === 'vang');
    }).map(function (d) {
      var b = sessions[d.buoi_id];
      return { ngay: b.ngay, gio_bat_dau: b.gio_bat_dau, trang_thai: d.trang_thai, nhan_xet: d.nhan_xet || '' };
    }).sort(function (a, b) { return byTime(b, a); });

    var payments = (data.GoiHoc || []).filter(function (g) { return g.hoc_sinh_id === hs.id; })
      .map(function (g) {
        return { ngay_dong: g.ngay_dong, so_buoi: Number(g.so_buoi) || 0, so_tien: Number(g.so_tien) || 0, loai: g.loai };
      })
      .sort(function (a, b) { return a.ngay_dong < b.ngay_dong ? 1 : a.ngay_dong > b.ngay_dong ? -1 : 0; });

    return {
      ho_ten: hs.ho_ten,
      nhom: groupNames,
      so_du: bal,
      muc: level(bal, settings.nguong_canh_bao),
      nguong: settings.nguong_canh_bao,
      sap_toi: upcoming,
      lich_su: history,
      dong_tien: payments,
      hom_nay: today
    };
  }

  // ---------------------------------------------------------------------------
  // CÁC THAO TÁC GHI (chỉ giáo viên). db có các hàm: all, insert, update, remove.
  // env có: now() → chuỗi ISO, today() → 'yyyy-mm-dd', rand(n) → chuỗi ngẫu nhiên n ký tự.
  // ---------------------------------------------------------------------------
  function exec(db, env, action, p) {
    p = p || {};
    var fn = ACTIONS[action];
    if (!fn) fail('Thao tác không hợp lệ: ' + action);
    return fn(db, env, p) || {};
  }

  function find(db, table, id, label) {
    id = str(id);
    var rows = db.all(table);
    for (var i = 0; i < rows.length; i++) if (rows[i][keyOf(table)] === id) return rows[i];
    if (label) fail('Không tìm thấy ' + label + '.');
    return null;
  }
  function newId(env) { return env.rand(12); }
  function merge(a, b) {
    var o = {}, k;
    for (k in a) if (Object.prototype.hasOwnProperty.call(a, k)) o[k] = a[k];
    for (k in b) if (Object.prototype.hasOwnProperty.call(b, k)) o[k] = b[k];
    return o;
  }

  function checkTimes(start, end) {
    if (!isTime(start) || !isTime(end)) fail('Giờ không hợp lệ (dạng HH:mm).');
    if (start >= end) fail('Giờ kết thúc phải sau giờ bắt đầu.');
  }

  /** Đồng bộ danh sách thành viên của một nhóm, hoặc danh sách nhóm của một HS. */
  function syncMembership(db, env, field, ownerId, otherField, otherIds) {
    var current = db.all('ThanhVienNhom').filter(function (m) { return m[field] === ownerId; });
    var want = {};
    otherIds.forEach(function (x) { want[x] = true; });
    var have = {};
    var remove = [];
    current.forEach(function (m) {
      if (want[m[otherField]] && !have[m[otherField]]) have[m[otherField]] = true;
      else remove.push(m.id);
    });
    if (remove.length) db.remove('ThanhVienNhom', remove);
    otherIds.forEach(function (x) {
      if (have[x]) return;
      var row = { id: newId(env), created_at: env.now() };
      row[field] = ownerId;
      row[otherField] = x;
      db.insert('ThanhVienNhom', row);
    });
  }

  function activeMembers(db, groupId) {
    var students = indexBy(db.all('HocSinh'), 'id');
    return uniq(db.all('ThanhVienNhom').filter(function (m) {
      return m.nhom_id === groupId && students[m.hoc_sinh_id] && students[m.hoc_sinh_id].trang_thai === 'dang_hoc';
    }).map(function (m) { return m.hoc_sinh_id; }));
  }

  function validStudentIds(db, ids) {
    var students = indexBy(db.all('HocSinh'), 'id');
    ids = uniq(ids || []);
    ids.forEach(function (id) { if (!students[id]) fail('Có học sinh không tồn tại trong danh sách.'); });
    return ids;
  }

  function sessionStudentIds(db, buoiId) {
    return db.all('DiemDanh').filter(function (d) { return d.buoi_id === buoiId; })
      .map(function (d) { return d.hoc_sinh_id; });
  }

  /** Thêm/bớt dòng điểm danh để khớp danh sách HS; HS mới có trạng thái 'chua'. */
  function syncSessionStudents(db, env, buoiId, ids) {
    var rows = db.all('DiemDanh').filter(function (d) { return d.buoi_id === buoiId; });
    var want = {};
    ids.forEach(function (x) { want[x] = true; });
    var have = {};
    var remove = [];
    rows.forEach(function (d) {
      if (want[d.hoc_sinh_id] && !have[d.hoc_sinh_id]) have[d.hoc_sinh_id] = true;
      else remove.push(d.id);
    });
    if (remove.length) db.remove('DiemDanh', remove);
    ids.forEach(function (x) {
      if (!have[x]) {
        db.insert('DiemDanh', { id: newId(env), buoi_id: buoiId, hoc_sinh_id: x, trang_thai: 'chua', nhan_xet: '', created_at: env.now() });
      }
    });
  }

  /** Buổi đã tồn tại "giống hệt" (cùng ngày, giờ bắt đầu, cùng nhóm hoặc cùng HS 1-1, chưa hủy)? */
  function isDuplicate(db, src, ngay, studentIds) {
    return db.all('BuoiHoc').some(function (b) {
      if (b.ngay !== ngay || b.gio_bat_dau !== src.gio_bat_dau || b.loai !== src.loai || b.trang_thai === 'huy') return false;
      if (b.loai === 'nhom') return b.nhom_id === src.nhom_id;
      var ids = sessionStudentIds(db, b.id);
      return ids.length === 1 && studentIds.length === 1 && ids[0] === studentIds[0];
    });
  }

  /** Tạo một bản sao của buổi src vào ngày ngay theo quy tắc mục 6.2. Trả về true nếu tạo. */
  function cloneSession(db, env, src, ngay) {
    var ids;
    if (src.loai === 'nhom') ids = activeMembers(db, src.nhom_id);
    else ids = sessionStudentIds(db, src.id).slice(0, 1);
    if (isDuplicate(db, src, ngay, ids)) return false;
    var b = {
      id: newId(env), ngay: ngay, gio_bat_dau: src.gio_bat_dau, gio_ket_thuc: src.gio_ket_thuc,
      loai: src.loai, nhom_id: src.loai === 'nhom' ? src.nhom_id : '', san_id: src.san_id,
      trang_thai: 'du_kien', ghi_chu: '', created_at: env.now()
    };
    db.insert('BuoiHoc', b);
    syncSessionStudents(db, env, b.id, ids);
    return true;
  }

  function setSetting(db, key, value) {
    var row = find(db, 'CaiDat', key);
    if (row) db.update('CaiDat', { khoa: key, gia_tri: String(value) });
    else db.insert('CaiDat', { khoa: key, gia_tri: String(value) });
  }

  var ACTIONS = {
    // ----- Học sinh -----
    saveStudent: function (db, env, p) {
      var ho_ten = str(p.ho_ten);
      if (!ho_ten) fail('Vui lòng nhập họ tên.');
      var nam_sinh = str(p.nam_sinh);
      if (nam_sinh && !/^(19|20)\d{2}$/.test(nam_sinh)) fail('Năm sinh không hợp lệ.');
      var sdt = str(p.sdt).replace(/[^\d+]/g, '');
      var fields = { ho_ten: ho_ten, sdt: sdt, nam_sinh: nam_sinh, trinh_do: str(p.trinh_do), ghi_chu: str(p.ghi_chu) };
      var id;
      if (p.id) {
        var old = find(db, 'HocSinh', p.id, 'học sinh');
        db.update('HocSinh', merge(old, fields));
        id = old.id;
      } else {
        id = newId(env);
        db.insert('HocSinh', merge(fields, { id: id, trang_thai: 'dang_hoc', ma_link: env.rand(40), created_at: env.now() }));
      }
      if (Array.isArray(p.nhom_ids)) {
        var groups = indexBy(db.all('Nhom'), 'id');
        var gids = uniq(p.nhom_ids).filter(function (g) { return groups[g]; });
        syncMembership(db, env, 'hoc_sinh_id', id, 'nhom_id', gids);
      }
      return { id: id };
    },

    setStudentStatus: function (db, env, p) {
      var hs = find(db, 'HocSinh', p.id, 'học sinh');
      if (p.trang_thai !== 'dang_hoc' && p.trang_thai !== 'nghi') fail('Trạng thái không hợp lệ.');
      db.update('HocSinh', merge(hs, { trang_thai: p.trang_thai }));
    },

    regenLink: function (db, env, p) {
      var hs = find(db, 'HocSinh', p.id, 'học sinh');
      var code = env.rand(40);
      db.update('HocSinh', merge(hs, { ma_link: code }));
      return { ma_link: code };
    },

    // ----- Nhóm -----
    saveGroup: function (db, env, p) {
      var ten = str(p.ten);
      if (!ten) fail('Vui lòng nhập tên nhóm.');
      var gs = str(p.gio_bat_dau), ge = str(p.gio_ket_thuc);
      if (gs || ge) checkTimes(gs, ge);
      var san = str(p.san_mac_dinh);
      if (san) find(db, 'San', san, 'sân');
      var tt = p.trang_thai === 'ngung' ? 'ngung' : 'hoat_dong';
      var fields = { ten: ten, san_mac_dinh: san, gio_bat_dau: gs, gio_ket_thuc: ge, trang_thai: tt };
      var id;
      if (p.id) {
        var old = find(db, 'Nhom', p.id, 'nhóm');
        db.update('Nhom', merge(old, fields));
        id = old.id;
      } else {
        id = newId(env);
        db.insert('Nhom', merge(fields, { id: id, created_at: env.now() }));
      }
      if (Array.isArray(p.member_ids)) {
        syncMembership(db, env, 'nhom_id', id, 'hoc_sinh_id', validStudentIds(db, p.member_ids));
      }
      return { id: id };
    },

    // ----- Sân -----
    saveCourt: function (db, env, p) {
      var ten = str(p.ten);
      if (!ten) fail('Vui lòng nhập tên sân.');
      var link = str(p.link_ban_do);
      if (link && !/^https?:\/\//i.test(link)) fail('Link bản đồ phải bắt đầu bằng http:// hoặc https://');
      var fields = { ten: ten, dia_chi: str(p.dia_chi), link_ban_do: link };
      if (p.id) {
        var old = find(db, 'San', p.id, 'sân');
        db.update('San', merge(old, fields));
        return { id: old.id };
      }
      var id = newId(env);
      db.insert('San', merge(fields, { id: id, created_at: env.now() }));
      return { id: id };
    },

    deleteCourt: function (db, env, p) {
      var c = find(db, 'San', p.id, 'sân');
      var used = db.all('BuoiHoc').some(function (b) { return b.san_id === c.id; }) ||
        db.all('Nhom').some(function (g) { return g.san_mac_dinh === c.id; });
      if (used) fail('Sân này đang được dùng trong buổi học hoặc nhóm nên không xóa được.');
      db.remove('San', [c.id]);
    },

    // ----- Buổi học -----
    saveSession: function (db, env, p) {
      var ngay = str(p.ngay);
      if (!isDate(ngay)) fail('Ngày không hợp lệ.');
      checkTimes(str(p.gio_bat_dau), str(p.gio_ket_thuc));
      var loai = p.loai === '1-1' ? '1-1' : 'nhom';
      var nhom_id = '';
      if (loai === 'nhom') {
        nhom_id = str(p.nhom_id);
        if (!nhom_id) fail('Vui lòng chọn nhóm.');
        find(db, 'Nhom', nhom_id, 'nhóm');
      }
      var san = str(p.san_id);
      if (san) find(db, 'San', san, 'sân');
      var ids;
      if (Array.isArray(p.hoc_sinh_ids)) ids = validStudentIds(db, p.hoc_sinh_ids);
      else if (loai === 'nhom' && !p.id) ids = activeMembers(db, nhom_id);
      if (loai === '1-1' && (!ids || ids.length !== 1)) fail('Buổi 1-1 cần chọn đúng 1 học sinh.');
      var fields = {
        ngay: ngay, gio_bat_dau: str(p.gio_bat_dau), gio_ket_thuc: str(p.gio_ket_thuc),
        loai: loai, nhom_id: nhom_id, san_id: san, ghi_chu: str(p.ghi_chu)
      };
      var id;
      if (p.id) {
        var old = find(db, 'BuoiHoc', p.id, 'buổi học');
        db.update('BuoiHoc', merge(old, fields));
        id = old.id;
      } else {
        id = newId(env);
        db.insert('BuoiHoc', merge(fields, { id: id, trang_thai: 'du_kien', created_at: env.now() }));
      }
      if (ids) syncSessionStudents(db, env, id, ids);
      return { id: id };
    },

    copySession: function (db, env, p) {
      var src = find(db, 'BuoiHoc', p.id, 'buổi học');
      var dates = uniq(p.dates || []);
      if (!dates.length) fail('Chọn ít nhất một ngày.');
      dates.forEach(function (d) { if (!isDate(d)) fail('Ngày không hợp lệ: ' + d); });
      var created = 0, skipped = 0;
      dates.forEach(function (d) { if (cloneSession(db, env, src, d)) created++; else skipped++; });
      return { created: created, skipped: skipped };
    },

    copyWeek: function (db, env, p) {
      var ws = str(p.week_start);
      if (!isDate(ws) || weekday(ws) !== 0) fail('Ngày đầu tuần không hợp lệ.');
      var we = addDays(ws, 6);
      var src = db.all('BuoiHoc').filter(function (b) {
        return b.ngay >= ws && b.ngay <= we && b.trang_thai !== 'huy';
      }).sort(byTime);
      var created = 0, skipped = 0;
      src.forEach(function (b) { if (cloneSession(db, env, b, addDays(b.ngay, 7))) created++; else skipped++; });
      return { created: created, skipped: skipped, total: src.length };
    },

    cancelSession: function (db, env, p) {
      var b = find(db, 'BuoiHoc', p.id, 'buổi học');
      var tt;
      if (p.huy) tt = 'huy';
      else {
        var marked = db.all('DiemDanh').some(function (d) { return d.buoi_id === b.id && d.trang_thai !== 'chua'; });
        tt = marked ? 'da_diem_danh' : 'du_kien';
      }
      db.update('BuoiHoc', merge(b, { trang_thai: tt }));
    },

    deleteSession: function (db, env, p) {
      var b = find(db, 'BuoiHoc', p.id, 'buổi học');
      var rows = db.all('DiemDanh').filter(function (d) { return d.buoi_id === b.id; });
      var attended = rows.some(function (d) { return d.trang_thai !== 'chua'; });
      if (b.trang_thai === 'da_diem_danh' || attended) fail('Buổi đã điểm danh nên không xóa được. Bạn có thể Hủy buổi.');
      if (rows.length) db.remove('DiemDanh', rows.map(function (d) { return d.id; }));
      db.remove('BuoiHoc', [b.id]);
    },

    saveAttendance: function (db, env, p) {
      var b = find(db, 'BuoiHoc', p.buoi_id, 'buổi học');
      if (b.trang_thai === 'huy') fail('Buổi này đã hủy. Hãy khôi phục buổi trước khi điểm danh.');
      var list = Array.isArray(p.rows) ? p.rows : [];
      var ids = validStudentIds(db, list.map(function (r) { return r.hoc_sinh_id; }));
      if (ids.length !== list.length) fail('Danh sách điểm danh bị trùng học sinh.');
      var byStudent = {};
      list.forEach(function (r) {
        var tt = r.trang_thai;
        if (tt !== 'chua' && tt !== 'co_mat' && tt !== 'vang') fail('Trạng thái điểm danh không hợp lệ.');
        byStudent[str(r.hoc_sinh_id)] = { trang_thai: tt, nhan_xet: str(r.nhan_xet) };
      });
      syncSessionStudents(db, env, b.id, ids);
      db.all('DiemDanh').forEach(function (d) {
        if (d.buoi_id !== b.id) return;
        var want = byStudent[d.hoc_sinh_id];
        if (want && (want.trang_thai !== d.trang_thai || want.nhan_xet !== str(d.nhan_xet))) {
          db.update('DiemDanh', merge(d, want));
        }
      });
      var upd = { trang_thai: 'da_diem_danh' };
      if (p.ghi_chu !== undefined) upd.ghi_chu = str(p.ghi_chu);
      db.update('BuoiHoc', merge(b, upd));
    },

    // ----- Gói học / tiền -----
    savePackage: function (db, env, p) {
      var hs = find(db, 'HocSinh', p.hoc_sinh_id, 'học sinh');
      var loai = p.loai === 'so_du_dau_ky' ? 'so_du_dau_ky' : 'mua_goi';
      var ngay = str(p.ngay_dong);
      if (!isDate(ngay)) fail('Ngày đóng không hợp lệ.');
      var soBuoi = toInt(p.so_buoi);
      if (isNaN(soBuoi)) fail('Số buổi phải là số nguyên.');
      var soTien = loai === 'mua_goi' ? toInt(p.so_tien === '' ? 0 : p.so_tien) : 0;
      if (isNaN(soTien) || soTien < 0) fail('Số tiền không hợp lệ.');
      if (loai === 'mua_goi' && soBuoi <= 0) fail('Gói mua phải có số buổi lớn hơn 0.');
      if (loai === 'so_du_dau_ky' && soBuoi === 0) fail('Số dư đầu kỳ phải khác 0 (được nhập số âm nếu đang nợ).');
      var fields = { hoc_sinh_id: hs.id, ngay_dong: ngay, so_buoi: soBuoi, so_tien: soTien, loai: loai, ghi_chu: str(p.ghi_chu) };
      if (p.id) {
        var old = find(db, 'GoiHoc', p.id, 'lần nạp gói');
        db.update('GoiHoc', merge(old, fields));
        return { id: old.id };
      }
      var id = newId(env);
      db.insert('GoiHoc', merge(fields, { id: id, created_at: env.now() }));
      return { id: id };
    },

    deletePackage: function (db, env, p) {
      var g = find(db, 'GoiHoc', p.id, 'lần nạp gói');
      db.remove('GoiHoc', [g.id]);
    },

    // ----- Cài đặt -----
    saveSettings: function (db, env, p) {
      if (p.nguong_canh_bao !== undefined) {
        var th = toInt(p.nguong_canh_bao);
        if (isNaN(th) || th < 0 || th > 100) fail('Ngưỡng cảnh báo không hợp lệ.');
        setSetting(db, 'nguong_canh_bao', th);
      }
      if (Array.isArray(p.trinh_do)) {
        var levels = uniq(p.trinh_do);
        if (!levels.length) fail('Cần ít nhất một trình độ.');
        setSetting(db, 'trinh_do', JSON.stringify(levels));
      }
      if (Array.isArray(p.goi_mau)) {
        var presets = p.goi_mau.map(function (g) {
          var t = str(g.ten), b = toInt(g.so_buoi), m = toInt(g.so_tien === '' ? 0 : g.so_tien);
          if (!t) fail('Gói mẫu cần có tên.');
          if (isNaN(b) || b <= 0) fail('Gói mẫu "' + t + '": số buổi phải lớn hơn 0.');
          if (isNaN(m) || m < 0) fail('Gói mẫu "' + t + '": số tiền không hợp lệ.');
          return { ten: t, so_buoi: b, so_tien: m };
        });
        var old = db.all('GoiMau').map(function (g) { return g.id; });
        if (old.length) db.remove('GoiMau', old);
        presets.forEach(function (g) { db.insert('GoiMau', merge(g, { id: newId(env), created_at: env.now() })); });
      }
    }
  };

  var api = {
    SCHEMA: SCHEMA,
    NUMBER_FIELDS: NUMBER_FIELDS,
    DATE_FIELDS: DATE_FIELDS,
    TIME_FIELDS: TIME_FIELDS,
    DEFAULT_LEVELS: DEFAULT_LEVELS,
    DEFAULT_THRESHOLD: DEFAULT_THRESHOLD,
    keyOf: keyOf,
    isDate: isDate,
    isTime: isTime,
    addDays: addDays,
    weekday: weekday,
    mondayOf: mondayOf,
    addMonths: addMonths,
    byTime: byTime,
    snapshot: snapshot,
    settingsOf: settingsOf,
    balances: balances,
    level: level,
    levelText: levelText,
    monthStats: monthStats,
    revenueByMonth: revenueByMonth,
    parentView: parentView,
    exec: exec,
    ACTION_NAMES: Object.keys(ACTIONS)
  };
  return api;
})();

if (typeof module !== 'undefined' && module.exports) module.exports = BCore;
