// Injected into the SongSelect session webview as an initialization script.
// Runs fetch() inside the real, logged-in browser session and posts results
// back to Rust through the single `bridge_reply` IPC command.
(function () {
  "use strict";
  if (window.location.origin !== "https://songselect.ccli.com") return;
  if (window.__ccliBridge) return;

  var cachedToken = null;

  function reply(payload) {
    var ipc = window.__TAURI_INTERNALS__;
    if (!ipc || typeof ipc.invoke !== "function") {
      console.error("[ccli-bridge] Tauri IPC unavailable");
      return;
    }
    return ipc.invoke("bridge_reply", { reply: payload }).catch(function (e) {
      console.error("[ccli-bridge] bridge_reply failed", e);
    });
  }

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () {
        var s = String(r.result);
        resolve(s.slice(s.indexOf(",") + 1));
      };
      r.onerror = function () {
        reject(r.error);
      };
      r.readAsDataURL(blob);
    });
  }

  // The SongSelect frontend keeps the antiforgery token on its profile object,
  // loaded from /api/user/GetProfileDetails (or preloaded as initialSSProfile).
  function fetchProfile() {
    return fetch("/api/user/GetProfileDetails", {
      credentials: "include",
      redirect: "manual",
    }).then(function (r) {
      if (r.type === "opaqueredirect") return { expired: true, profile: null };
      return r.json().then(function (env) {
        return {
          expired: false,
          status: r.status,
          profile: env && env.payload ? env.payload : null,
        };
      });
    });
  }

  // Returns { token, source } without exposing the value to anything but fetch.
  function findToken(forceRefresh) {
    if (cachedToken && !forceRefresh) {
      return Promise.resolve({
        token: cachedToken.token,
        source: cachedToken.source + " (cached)",
      });
    }
    var initial = window.initialSSProfile;
    if (!forceRefresh && initial && initial.antiForgeryToken) {
      cachedToken = {
        token: initial.antiForgeryToken,
        source: "initialSSProfile",
      };
      return Promise.resolve(cachedToken);
    }
    return fetchProfile().then(function (p) {
      var t = p.profile && p.profile.antiForgeryToken;
      cachedToken = t ? { token: t, source: "GetProfileDetails" } : null;
      return (
        cachedToken || {
          token: null,
          source: p.expired ? "session-expired" : "not-found",
        }
      );
    });
  }

  function run(req) {
    var started = Date.now();
    var url = new URL(req.path, window.location.origin);
    Object.keys(req.query || {}).forEach(function (k) {
      url.searchParams.set(k, req.query[k]);
    });
    if (url.origin !== window.location.origin) {
      return reply({ id: req.id, error: "refusing cross-origin request" });
    }

    var init = {
      method: req.method,
      credentials: "include",
      referrer: req.referrer || window.location.href,
      headers: {},
      redirect: "manual",
    };
    if (req.form) {
      var fd = new FormData();
      req.form.forEach(function (pair) {
        fd.append(pair[0], pair[1]);
      });
      init.body = fd;
    }

    var tokenSource = null;

    function attempt(refreshToken, isRetry) {
      var tokenStep = req.antiforgery
        ? findToken(refreshToken)
        : Promise.resolve(null);
      return tokenStep
        .then(function (t) {
          if (t) {
            tokenSource = t.source;
            if (t.token) init.headers["requestverificationtoken"] = t.token;
          }
          return fetch(url.toString(), init);
        })
        .then(function (res) {
          // Like the SongSelect app: 409 means a stale antiforgery token.
          if (req.antiforgery && res.status === 409 && !isRetry) {
            cachedToken = null;
            return attempt(true, true);
          }
          return res;
        });
    }

    return attempt(false, false)
      .then(function (res) {
        if (res.type === "opaqueredirect") {
          return reply({
            id: req.id,
            status: 0,
            opaqueRedirect: true,
            bodyIsBase64: !!req.wantBytes,
            body: "",
            tokenSource: tokenSource,
            elapsedMs: Date.now() - started,
          });
        }
        var ct = res.headers.get("content-type") || "";
        var body = req.wantBytes ? res.blob().then(blobToBase64) : res.text();
        return body.then(function (b) {
          return reply({
            id: req.id,
            status: res.status,
            redirected: res.redirected,
            finalUrl: res.url,
            contentType: ct,
            bodyIsBase64: !!req.wantBytes,
            body: b,
            tokenSource: tokenSource,
            elapsedMs: Date.now() - started,
          });
        });
      })
      .catch(function (e) {
        return reply({ id: req.id, error: String((e && e.message) || e) });
      });
  }

  // Investigation helper: reports where things live, never token values.
  function diagnose(req) {
    var inputs = Array.prototype.map.call(
      document.querySelectorAll('input[type="hidden"]'),
      function (i) {
        return { name: i.name, valueLength: (i.value || "").length };
      },
    );
    var metas = Array.prototype.map.call(
      document.querySelectorAll("meta[name]"),
      function (m) {
        return m.getAttribute("name");
      },
    );
    var scripts = Array.prototype.map.call(
      document.querySelectorAll("script[src]"),
      function (s) {
        return s.src;
      },
    );
    var globals = Object.keys(window).filter(function (k) {
      return (
        /token|csrf|antiforgery|config|state|__/i.test(k) &&
        k !== "__ccliBridge"
      );
    });
    return Promise.all([findToken(true), fetchProfile()]).then(function (both) {
      var t = both[0];
      var p = both[1];
      return reply({
        id: req.id,
        status: 200,
        ok: true,
        contentType: "application/json",
        bodyIsBase64: false,
        body: JSON.stringify({
          location: window.location.href,
          title: document.title,
          readyState: document.readyState,
          userAgent: navigator.userAgent,
          jsVisibleCookieNames: document.cookie
            .split(";")
            .map(function (c) {
              return c.split("=")[0].trim();
            })
            .filter(Boolean),
          hiddenInputs: inputs,
          metaNames: metas,
          scriptSrcs: scripts,
          interestingGlobals: globals,
          antiforgery: {
            source: t.source,
            length: t.token ? t.token.length : 0,
          },
          hasInitialSSProfile: !!window.initialSSProfile,
          profile: p.profile
            ? {
                signedIn: p.profile.signedIn,
                subscriptionLevel: p.profile.subscriptionLevel,
                keys: Object.keys(p.profile),
              }
            : { expired: p.expired, status: p.status },
        }),
      });
    });
  }

  Object.defineProperty(window, "__ccliBridge", {
    value: Object.freeze({ run: run, diagnose: diagnose }),
    writable: false,
    configurable: false,
  });
})();
