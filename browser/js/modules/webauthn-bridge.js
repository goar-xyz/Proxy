/* Proxy Browser — WebAuthn Passkey Embedder Bridge
 * Safely proxies navigator.credentials.{get,create} to window.__webauthn_interface__
 * when a native WebView embedder is attached; preserves native WebAuthn on regular web/PWA.
 */
(function () {
  "use strict";
  const PB = (window.PB = window.PB || {});

  function base64urlEncode(buffer) {
    const bytes = buffer instanceof Uint8Array
      ? buffer
      : new Uint8Array(buffer && buffer.buffer ? buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) : buffer);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function base64urlDecode(value) {
    const s = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
    const pad = s.length % 4;
    const padded = pad === 0 ? s : s + "=".repeat(4 - pad);
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  }

  function credentialManagerDecode(raw) {
    const cred = Object.assign({}, raw);
    if (cred.rawId) cred.rawId = base64urlDecode(cred.rawId);
    const resp = Object.assign({}, cred.response || {});
    if (resp.clientDataJSON) resp.clientDataJSON = base64urlDecode(resp.clientDataJSON);
    if (resp.attestationObject) resp.attestationObject = base64urlDecode(resp.attestationObject);
    if (resp.authenticatorData) resp.authenticatorData = base64urlDecode(resp.authenticatorData);
    if (resp.signature) resp.signature = base64urlDecode(resp.signature);
    if (resp.userHandle) resp.userHandle = base64urlDecode(resp.userHandle);
    const transports = Array.isArray(resp.transports) ? resp.transports.slice() : [];
    resp.getTransports = function () { return transports; };
    cred.response = resp;
    cred.getClientExtensionResults = function () { return cred.clientExtensionResults || {}; };
    return cred;
  }

  function encodeCredentialDescriptors(list) {
    if (!Array.isArray(list)) return list;
    return list.map((item) => {
      if (!item || typeof item !== "object") return item;
      const copy = Object.assign({}, item);
      if (copy.id !== undefined && copy.id !== null && typeof copy.id !== "string") {
        copy.id = base64urlEncode(copy.id);
      }
      return copy;
    });
  }

  function serializePublicKey(pk) {
    const copy = Object.assign({}, pk);
    if (copy.challenge !== undefined && typeof copy.challenge !== "string") {
      copy.challenge = base64urlEncode(copy.challenge);
    }
    if (copy.user && typeof copy.user === "object") {
      copy.user = Object.assign({}, copy.user);
      if (copy.user.id !== undefined && typeof copy.user.id !== "string") {
        copy.user.id = base64urlEncode(copy.user.id);
      }
    }
    if (copy.excludeCredentials) {
      copy.excludeCredentials = encodeCredentialDescriptors(copy.excludeCredentials);
    }
    if (copy.allowCredentials) {
      copy.allowCredentials = encodeCredentialDescriptors(copy.allowCredentials);
    }
    return copy;
  }

  function init(win) {
    const w = win || (typeof window !== "undefined" ? window : null);
    if (!w) return { active: false, reason: "no-window" };

    const iface = w.__webauthn_interface__;
    const hasEmbedder = Boolean(
      iface &&
      typeof iface.addEventListener === "function" &&
      typeof iface.postMessage === "function"
    );

    const hooks = (w.__webauthn_hooks__ = w.__webauthn_hooks__ || {});
    hooks.CM_base64url_encode = base64urlEncode;
    hooks.CM_base64url_decode = base64urlDecode;
    hooks.credentialManagerDecode = credentialManagerDecode;

    if (!hasEmbedder) {
      return { active: false, reason: "no-embedder" };
    }

    let pendingResolveGet = null;
    let pendingRejectGet = null;
    let pendingResolveCreate = null;
    let pendingRejectCreate = null;

    function makeDOMError(data) {
      const msg = (data && data.domExceptionMessage) || "WebAuthn request failed";
      const name = (data && data.domExceptionName) || "NotAllowedError";
      return typeof DOMException === "function"
        ? new DOMException(msg, name)
        : Object.assign(new Error(msg), { name });
    }

    function onReplyGet(reply) {
      if (pendingResolveGet === null || pendingRejectGet === null) {
        return;
      }
      const resolve = pendingResolveGet;
      const reject = pendingRejectGet;
      pendingResolveGet = null;
      pendingRejectGet = null;
      if (reply.status !== "success") {
        reject(makeDOMError(reply.data));
        return;
      }
      resolve(credentialManagerDecode(reply.data || {}));
    }

    function onReplyCreate(reply) {
      if (pendingResolveCreate === null || pendingRejectCreate === null) {
        return;
      }
      const resolve = pendingResolveCreate;
      const reject = pendingRejectCreate;
      pendingResolveCreate = null;
      pendingRejectCreate = null;
      if (reply.status !== "success") {
        reject(makeDOMError(reply.data));
        return;
      }
      resolve(credentialManagerDecode(reply.data || {}));
    }

    function onReply(msg) {
      let reply;
      try {
        reply = typeof msg.data === "string" ? JSON.parse(msg.data) : msg.data;
      } catch (_) {
        return;
      }
      if (!reply || typeof reply !== "object") return;
      if (reply.type === "get") onReplyGet(reply);
      else if (reply.type === "create") onReplyCreate(reply);
    }

    function create(request) {
      if (!request || !("publicKey" in request)) {
        return hooks.originalCreateFunction.call(w.navigator.credentials, request);
      }
      const ret = new Promise((resolve, reject) => {
        if (pendingRejectCreate) pendingRejectCreate(makeDOMError({ domExceptionName: "AbortError", domExceptionMessage: "Superseded by a new request" }));
        pendingResolveCreate = resolve;
        pendingRejectCreate = reject;
      });
      const payload = { type: "create", request: serializePublicKey(request.publicKey) };
      iface.postMessage(JSON.stringify(payload));
      return ret;
    }

    function get(request) {
      if (!request || !("publicKey" in request)) {
        return hooks.originalGetFunction.call(w.navigator.credentials, request);
      }
      const ret = new Promise((resolve, reject) => {
        if (pendingRejectGet) pendingRejectGet(makeDOMError({ domExceptionName: "AbortError", domExceptionMessage: "Superseded by a new request" }));
        pendingResolveGet = resolve;
        pendingRejectGet = reject;
      });
      const payload = { type: "get", request: serializePublicKey(request.publicKey) };
      iface.postMessage(JSON.stringify(payload));
      return ret;
    }

    hooks.create = create;
    hooks.get = get;
    hooks.onReplyGet = onReplyGet;
    hooks.onReplyCreate = onReplyCreate;
    hooks.onReply = onReply;

    if (w.navigator && w.navigator.credentials) {
      if (!hooks.originalGetFunction) hooks.originalGetFunction = w.navigator.credentials.get;
      if (!hooks.originalCreateFunction) hooks.originalCreateFunction = w.navigator.credentials.create;
      w.navigator.credentials.get = get;
      w.navigator.credentials.create = create;
    }

    if (typeof w.PublicKeyCredential !== "function") {
      w.PublicKeyCredential = function PublicKeyCredential() {};
    }
    if (typeof w.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== "function") {
      w.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = function () {
        return Promise.resolve(true);
      };
    }

    iface.addEventListener("message", onReply);
    return { active: true, reason: "embedder-attached" };
  }

  PB.WebAuthnBridge = {
    base64urlEncode,
    base64urlDecode,
    credentialManagerDecode,
    serializePublicKey,
    init
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = PB.WebAuthnBridge;
  }
})();
