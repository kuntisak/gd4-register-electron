// Local simulator of the parts of robot_backend/opd_api that the register app uses.
// TEST DATA ONLY: devices, baskets and one synthetic prescription built from
// src/app/core/print/__fixtures__/itemidentify.json (all patient values are fake).
// Writes only change this process's memory; nothing leaves the machine.
//   node scripts/mock-api.cjs [port]     (default 6500)
// Then set Server URL in the app's Settings to http://localhost:<port>.
//   POST /mock/reset  puts the test prescription back to its starting state.
const fs = require("fs");
const http = require("http");
const path = require("path");

const PORT = Number(process.argv[2]) || 6500;
const FIXTURE = path.join(
  __dirname,
  "..",
  "src",
  "app",
  "core",
  "print",
  "__fixtures__",
  "itemidentify.json",
);

// ---- devices (collection "devices"); orderzone is an Int32 in Mongo --------------------
const DEVICES = [
  {
    deviceCode: "LED-X3",
    deviceName: "LED-X3",
    sortOrder: 1,
    orderzone: 20,
    isEnabled: "Y",
    computerName: "LAPTOP-DEVKO",
  },
  {
    deviceCode: "LED-Z3",
    deviceName: "LED-Z3",
    sortOrder: 0,
    orderzone: 20,
    isEnabled: "Y",
    computerName: "PC-TEST-2",
  },
  {
    deviceCode: "BULKY",
    deviceName: "BULKY",
    sortOrder: 14,
    orderzone: 20,
    isEnabled: "Y",
    computerName: "PC-TEST-3",
  },
  {
    deviceCode: "LED-Z4",
    deviceName: "LED-Z4",
    sortOrder: 14,
    orderzone: 20,
    isEnabled: "Y",
    computerName: "PC-TEST-3",
  },
  {
    deviceCode: "R1",
    deviceName: "R1",
    sortOrder: 10,
    orderzone: 6,
    isEnabled: "Y",
    computerName: "GD4-OREG-06",
  },
];
const devicesOf = (computerName) =>
  DEVICES.filter((d) => d.computerName === computerName);

// ---- baskets: number 1..20, RFID "TESTBASKET01".. ---------------------------------------
const BASKETS = Array.from({ length: 20 }, (_, i) => ({
  no: i + 1,
  rfid: "TESTBASKET" + String(i + 1).padStart(2, "0"),
}));

// ---- the test prescription: zone 20, first zone LED-X3 ----------------------------------
let rx;
// An older prescription of today, dispensed but never closed: it still carries basket 9.
let oldRows;
function resetRx() {
  const now = new Date().toISOString();
  oldRows = [1, 2].map((seq) => ({
    _id: "0000000000000000000000a" + seq,
    _id_prescription: "0000000000000000000000b1",
    prescriptionno: "TEST20-OLD",
    qn: "T 000",
    patientname: "ทดสอบ ใบเก่า",
    seq,
    basketid: "TESTBASKET09",
    basketno: "9",
    regisdatetime: now,
    medtransferdatetime: null,
    voiddatetime: null,
  }));
  rx = JSON.parse(fs.readFileSync(FIXTURE, "utf8")).data[0];
  Object.assign(rx, {
    prescriptionno: "TEST20-0001",
    qn: "T 001",
    firstzone: "LED-X3",
    ordercreatedate: now,
    genorderdatetime: now,
    filterdate: now.slice(0, 10),
    regisdatetime: null,
    medtransferdatetime: null,
    medtransferusername: null,
    jobdatetime: null,
    voiddatetime: null,
  });
  rx.packagemaster.forEach((p, i) =>
    Object.assign(p, {
      prescriptionno: rx.prescriptionno,
      _id_prescription: rx._id,
      qn: rx.qn,
      shelfzone: "LED-X3",
      shelfname: String(301 + i),
      orderzone: 20,
      sortorder: 1,
      ordercreatedate: now,
      genorderdatetime: now,
      filterdate: rx.filterdate,
      basketid: null,
      basketno: null,
      regisdatetime: null,
      regisuserid: null,
      regisusername: null,
      medtransferdatetime: null,
      medtransferuserid: null,
      medtransferusername: null,
      jobdatetime: null,
      voiddatetime: null,
    }),
  );
}
resetRx();

const ok = (data) => ({ status: 200, data });
const bad = (msg) => ({ status: 400, data: msg });
const stamp = (v) => (v === "datetime" ? new Date().toISOString() : v);

// Mongo-style exact match on plain keys.
const find = (list, q) =>
  list.filter((d) =>
    Object.entries(q || {}).every(
      ([k, v]) => typeof v !== "object" && String(d[k]) === String(v),
    ),
  );

const TEST_USER = { userID: "TEST", username: "TEST", fullname: "ทดสอบ ระบบ" };

const ROUTES = {
  "/device/all": (b) => ok(find(DEVICES, b)),

  // sign-in with test values only: user test / password test, or the badge gd4|TEST
  "/master/login": (b) =>
    ok(b.username === "test" && b.password === "test" ? TEST_USER : null),
  "/master/login/user": (b) => ok(b.username === "TEST" ? TEST_USER : null),
  // staff name of an id (confirmer on the guide sheet)
  "/master/login/user/v2": (b) =>
    String(b.username).toLowerCase() === "pha000"
      ? ok([
          {
            userID: "PHA000",
            username: "PHA000",
            fullname: "ทดสอบ ผู้ยืนยัน",
          },
        ])
      : bad("ไม่พบข้อมูลผู้ใช้"),

  // queue: the next prescription whose first zone is one of this computer's devices
  "/packagemaster/order/firstzone": (b) => {
    const mine = devicesOf(b.computername).map((d) => d.deviceCode);
    return ok(
      !rx.regisdatetime &&
        !rx.medtransferdatetime &&
        mine.includes(rx.firstzone)
        ? [rx]
        : [],
    );
  },
  // counters: rows of today in this computer's zone
  "/packagemaster/countzone": (b) => {
    const dev = devicesOf(b.computername)[0];
    if (!dev)
      return bad("Cannot read properties of undefined (reading 'orderzone')");
    const rows = dev.orderzone === 20 ? rx.packagemaster : [];
    return ok([
      {
        jobscount: rows.filter((p) => !p.regisdatetime).length,
        jobstotal: rows.length,
      },
    ]);
  },
  // guide-sheet barcode (= prescription _id)
  "/packagemaster/order/itemidentify": (b) =>
    ok(
      b.itemidentify === rx._id &&
        devicesOf(b.computername).some((d) => d.orderzone === 20)
        ? [rx]
        : [],
    ),
  "/order/device/package/pres/v2": (b) =>
    ok({ prescription: b._id === rx._id ? [rx] : [] }),

  // baskets
  "/process/getnumberbasket": (b) =>
    ok(BASKETS.filter((x) => x.no >= Number(b.start) && x.no <= Number(b.end))),
  "/packagemaster/order/basketrfid": (b) =>
    ok(
      BASKETS.filter(
        (x) => x.rfid.toLowerCase() === String(b.rfid).toLowerCase(),
      ),
    ),

  // today's rows by filter, and the latest round of a basket (any day)
  "/packagemaster/order/orderbasket": (b) =>
    ok(find([...rx.packagemaster, ...oldRows], b)),
  "/packagemaster/order/basketrfidv2": (b) => {
    const rows = rx.packagemaster.filter(
      (p) =>
        p.basketid &&
        String(p.basketid).toLowerCase() === String(b.rfid).toLowerCase(),
    );
    return ok(rows.length ? rows : ["ไม่พบข้อมูล"]);
  },

  // writes: memory only ----------------------------------------------------------------
  "/packagemaster/updatepackagemaster/update": (b) => {
    for (const row of Array.isArray(b) ? b : [b]) {
      const p = [...rx.packagemaster, ...oldRows].find((x) => x._id === row._id);
      if (!p) return bad("mock: unknown package row " + row._id);
      for (const [k, v] of Object.entries(row))
        if (k !== "_id") p[k] = stamp(v);
    }
    return ok("mock: updated");
  },
  "/order/updaterxopd": (b) => {
    if (b._id !== rx._id) return bad("mock: unknown prescription " + b._id);
    for (const [k, v] of Object.entries(b)) if (k !== "_id") rx[k] = stamp(v);
    return ok("mock: updated");
  },
  "/order/orderendjob": (b) => {
    if (b._id_prescription !== rx._id)
      return bad("mock: unknown prescription " + b._id_prescription);
    const now = new Date().toISOString();
    for (const t of [rx, ...rx.packagemaster])
      Object.assign(t, {
        medtransferdatetime: now,
        medtransferuserid: b.medtransferuserid,
        medtransferusername: b.medtransferusername,
      });
    return ok("mock: closed");
  },
  "/mock/reset": () => {
    resetRx();
    return ok("mock: test prescription reset");
  },
};

http
  .createServer((req, res) => {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,HEAD,OPTIONS,POST",
      "Access-Control-Allow-Headers":
        "Origin, X-Requested-With, Content-Type, Accept, Authorization",
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors);
      return res.end();
    }
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      let body = {};
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        /* keep {} */
      }
      const route = ROUTES[req.url.split("?")[0]];
      const out = route
        ? route(body)
        : {
            status: 404,
            data: `mock: ${req.method} ${req.url} is not simulated`,
          };
      console.log(
        new Date().toISOString().slice(11, 19),
        req.method,
        req.url,
        JSON.stringify(body).slice(0, 120),
        "->",
        out.status,
      );
      res.writeHead(200, {
        ...cors,
        "Content-Type": "application/json; charset=utf-8",
      });
      res.end(JSON.stringify(out));
    });
  })
  .listen(PORT, "127.0.0.1", () =>
    console.log(
      `mock opd_api (test data, memory only) on http://localhost:${PORT}  |  scan code: ${rx._id}`,
    ),
  );
