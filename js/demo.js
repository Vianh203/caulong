/* demo.js — CHẾ ĐỘ DÙNG THỬ: giả lập máy chủ ngay trong trình duyệt, dữ liệu mẫu lưu ở localStorage.
 * Dùng đúng logic của core.js (giống hệt Core.gs trên Apps Script). */
(function () {
  'use strict';
  var C = window.BCore;
  var KEY = 'cl_demo_db';

  function rand(n) {
    var a = new Uint8Array(Math.ceil(n / 2));
    crypto.getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('').slice(0, n);
  }
  function today() {
    var p = {};
    new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(new Date()).forEach(function (x) { p[x.type] = x.value; });
    return p.year + '-' + p.month + '-' + p.day;
  }
  var env = {
    now: function () { return new Date().toISOString().slice(0, 19); },
    today: today,
    rand: rand
  };

  function MemDB(d) { this.d = d; }
  MemDB.prototype.all = function (t) { return (this.d[t] || []).slice(); };
  MemDB.prototype.insert = function (t, o) { (this.d[t] = this.d[t] || []).push(JSON.parse(JSON.stringify(o))); };
  MemDB.prototype.update = function (t, o) {
    var k = C.keyOf(t), arr = this.d[t] || [];
    for (var i = 0; i < arr.length; i++) if (arr[i][k] === o[k]) { arr[i] = JSON.parse(JSON.stringify(o)); return; }
    throw new Error('Không tìm thấy bản ghi để sửa.');
  };
  MemDB.prototype.remove = function (t, keys) {
    var k = C.keyOf(t);
    this.d[t] = (this.d[t] || []).filter(function (r) { return keys.indexOf(r[k]) < 0; });
  };

  function load() {
    try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; }
  }
  function save(d) { localStorage.setItem(KEY, JSON.stringify(d)); }

  // ---------------------------------------------------------------------------
  // Dữ liệu mẫu (tính theo ngày hôm nay)
  // ---------------------------------------------------------------------------
  function sample() {
    var t = today(), ws = C.mondayOf(t), now = env.now();
    var d = {};
    Object.keys(C.SCHEMA).forEach(function (k) { d[k] = []; });
    var db = new MemDB(d);
    d.CaiDat = [
      { khoa: 'email_giao_vien', gia_tri: 'giaovien@example.com' },
      { khoa: 'nguong_canh_bao', gia_tri: '2' },
      { khoa: 'trinh_do', gia_tri: JSON.stringify(C.DEFAULT_LEVELS) }
    ];
    d.GoiMau = [
      { id: rand(12), ten: 'Gói 8 buổi', so_buoi: 8, so_tien: 800000, created_at: now },
      { id: rand(12), ten: 'Gói 12 buổi', so_buoi: 12, so_tien: 1100000, created_at: now }
    ];
    function x(action, p) { return C.exec(db, env, action, p); }

    var s1 = x('saveCourt', { ten: 'Sân Cầu Giấy', dia_chi: '123 Trần Duy Hưng, Cầu Giấy', link_ban_do: 'https://maps.google.com/?q=san+cau+long+cau+giay' }).id;
    var s2 = x('saveCourt', { ten: 'Nhà thi đấu Thanh Xuân', dia_chi: '45 Nguyễn Trãi, Thanh Xuân' }).id;
    var g1 = x('saveGroup', { ten: 'Nhóm tối T3-T5', san_mac_dinh: s1, gio_bat_dau: '18:00', gio_ket_thuc: '19:30' }).id;
    var g2 = x('saveGroup', { ten: 'Nhóm sáng T7-CN', san_mac_dinh: s2, gio_bat_dau: '07:00', gio_ket_thuc: '08:30' }).id;

    var people = [
      ['Nguyễn Minh Anh', '0912345671', '2013', 'Cơ bản', [g1]],
      ['Trần Gia Bảo', '0912345672', '2012', 'Trung bình', [g1]],
      ['Lê Thu Hà', '0912345673', '2014', 'Mới học', [g1, g2]],
      ['Phạm Đức Huy', '0912345674', '2011', 'Nâng cao', [g1]],
      ['Hoàng Khánh Linh', '0912345675', '2013', 'Cơ bản', [g1]],
      ['Vũ Quang Minh', '0912345676', '2010', 'Trung bình', [g2]],
      ['Đặng Bảo Ngọc', '0912345677', '2015', 'Mới học', [g2]],
      ['Bùi Tuấn Phong', '0912345678', '2012', 'Cơ bản', [g2]],
      ['Đỗ Thanh Tâm', '0912345679', '1990', 'Trung bình', []]
    ];
    var ids = people.map(function (p) {
      return x('saveStudent', { ho_ten: p[0], sdt: p[1], nam_sinh: p[2], trinh_do: p[3], ghi_chu: '', nhom_ids: p[4] }).id;
    });
    x('saveStudent', { id: ids[3], ho_ten: people[3][0], sdt: people[3][1], nam_sinh: people[3][2], trinh_do: people[3][3], ghi_chu: 'Mục tiêu: thi giải trẻ quận', nhom_ids: [g1] });

    // Gói học: vài tháng gần đây để có biểu đồ
    var pk = [
      [0, -150, 'mua_goi', 12, 1100000], [1, -120, 'mua_goi', 8, 800000], [3, -100, 'mua_goi', 12, 1100000],
      [5, -95, 'mua_goi', 8, 800000], [6, -70, 'mua_goi', 8, 800000], [7, -60, 'mua_goi', 12, 1100000],
      [0, -40, 'mua_goi', 8, 800000], [3, -30, 'mua_goi', 12, 1100000], [5, -25, 'mua_goi', 12, 1100000],
      [2, -20, 'so_du_dau_ky', 2, 0], [4, -18, 'so_du_dau_ky', 5, 0], [8, -12, 'mua_goi', 8, 800000],
      [6, -3, 'mua_goi', 8, 800000], [1, -2, 'mua_goi', 8, 800000]
    ];
    pk.forEach(function (p) {
      x('savePackage', { hoc_sinh_id: ids[p[0]], ngay_dong: C.addDays(t, p[1]), loai: p[2], so_buoi: p[3], so_tien: p[4], ghi_chu: p[1] % 2 ? 'Chuyển khoản' : 'Tiền mặt' });
    });

    // Buổi học: 3 tuần trước → tuần này (Thứ 3, Thứ 5 nhóm 1; Thứ 7 nhóm 2; Thứ 4 học 1-1)
    var notes = ['Tiến bộ phần di chuyển chân.', 'Cần luyện thêm cú đánh cao tay.', 'Phát cầu ổn định hơn.', ''];
    for (var w = -3; w <= 1; w++) {
      var mon = C.addDays(ws, w * 7);
      [[1, g1], [3, g1], [5, g2]].forEach(function (sl, k) {
        var day = C.addDays(mon, sl[0]);
        var r = x('saveSession', { ngay: day, gio_bat_dau: sl[1] === g1 ? '18:00' : '07:00', gio_ket_thuc: sl[1] === g1 ? '19:30' : '08:30', loai: 'nhom', nhom_id: sl[1], san_id: sl[1] === g1 ? s1 : s2 });
        if (w === -1 && k === 1) { x('cancelSession', { id: r.id, huy: true }); return; }
        if (day < t) {
          var rowsNow = db.all('DiemDanh').filter(function (dd) { return dd.buoi_id === r.id; });
          x('saveAttendance', {
            buoi_id: r.id,
            rows: rowsNow.map(function (dd, j) {
              return { hoc_sinh_id: dd.hoc_sinh_id, trang_thai: (j + w + k) % 5 === 0 ? 'vang' : 'co_mat', nhan_xet: j === 0 ? notes[(w + 3 + k) % 4] : '' };
            })
          });
        }
      });
      var d1 = C.addDays(mon, 2);
      var one = x('saveSession', { ngay: d1, gio_bat_dau: '17:00', gio_ket_thuc: '18:00', loai: '1-1', hoc_sinh_ids: [ids[8]], san_id: s1 });
      if (d1 < t) x('saveAttendance', { buoi_id: one.id, rows: [{ hoc_sinh_id: ids[8], trang_thai: 'co_mat', nhan_xet: w === -1 ? 'Kỹ thuật bỏ nhỏ tốt.' : '' }] });
    }
    return d;
  }

  function data() {
    var d = load();
    if (!d) { d = sample(); save(d); }
    return d;
  }

  function call(action, payload) {
    return new Promise(function (resolve) {
      setTimeout(function () {
        try {
          var d = data(), db = new MemDB(d);
          if (action === 'parentView') {
            var v = C.parentView(C.snapshot(db), payload.ma_link, today());
            return resolve(v ? { ok: true, data: v } : { ok: false, code: 'NOT_FOUND', error: 'Link không hợp lệ hoặc đã được giáo viên thay link mới.' });
          }
          if (action === 'getAll') {
            var s = C.snapshot(db); s.today = today();
            return resolve({ ok: true, data: s });
          }
          if (C.ACTION_NAMES.indexOf(action) < 0) {
            return resolve({ ok: false, error: 'Chức năng này không có trong chế độ dùng thử.' });
          }
          var result = C.exec(db, env, action, payload);
          save(d);
          var snap = C.snapshot(db); snap.today = today();
          resolve({ ok: true, result: result, data: snap });
        } catch (e) {
          resolve({ ok: false, error: e.message || String(e) });
        }
      }, 250);
    });
  }

  window.DemoAPI = {
    call: call,
    ensure: function () { data(); },
    reset: function () { localStorage.removeItem(KEY); data(); },
    _sample: sample, _MemDB: MemDB, _env: env
  };
})();
