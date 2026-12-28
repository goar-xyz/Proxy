"use strict";

/* ===================== TAB CLASS ===================== */
/* ===================== PWAInAppWebView CONTROLLER ===================== */
(function (global) {
  "use strict";

  const _JSON_stringify = global.JSON.stringify;
  const _Array_slice = global.Array.prototype.slice;

  const UserScriptInjectionTime = {
    AT_DOCUMENT_START: 0,
    AT_DOCUMENT_END: 1
  };

  function createPWAInAppWebView(viewId, iframe, iframeContainer, bridgeSecret) {
    const iframeId = iframe ? iframe.id : null;
    const secret =
      bridgeSecret ||
      (global.crypto && global.crypto.randomUUID
        ? global.crypto.randomUUID()
        : String(Math.random()).slice(2));

    let titleObserver = null;
    let fullscreenListener = null;
    let loadListener = null;

    const webView = {
      viewId: viewId,
      iframeId: iframeId,
      iframe: null,
      iframeContainer: null,
      isFullscreen: false,
      documentTitle: null,
      functionMap: {},
      settings: {},
      javaScriptBridgeEnabled: true,

      // Replaces Flutter's native handler & script registries
      javaScriptHandlers: {},
      userScripts: [],
      listeners: {},

      // --- Event / Callback System (replaces _nativeCommunication) ---
      on: function (eventName, callback) {
        if (!webView.listeners[eventName]) {
          webView.listeners[eventName] = [];
        }
        webView.listeners[eventName].push(callback);
        return function off() {
          webView.off(eventName, callback);
        };
      },

      off: function (eventName, callback) {
        const list = webView.listeners[eventName];
        if (!list) return;
        webView.listeners[eventName] = list.filter(function (fn) {
          return fn !== callback;
        });
      },

      emit: function (eventName) {
        const args = _Array_slice.call(arguments, 1);
        const list = webView.listeners[eventName];
        let lastResult;
        if (list && list.length > 0) {
          for (let i = 0; i < list.length; i++) {
            lastResult = list[i].apply(webView, args);
          }
        }
        return lastResult;
      },

      // --- JS Bridge Handlers (replaces Flutter's onCallJsHandler) ---
      addJavaScriptHandler: function (handlerName, callback) {
        webView.javaScriptHandlers[handlerName] = callback;
      },

      removeJavaScriptHandler: function (handlerName) {
        delete webView.javaScriptHandlers[handlerName];
      },

      // --- User Scripts (replaces Flutter's getUserOnlyScriptsAt) ---
      addUserScript: function (userScript) {
        webView.userScripts.push({
          source: userScript.source || "",
          injectionTime:
            userScript.injectionTime ?? UserScriptInjectionTime.AT_DOCUMENT_END,
          allowedOriginRules: userScript.allowedOriginRules || null
        });
      },

      removeAllUserScripts: function () {
        webView.userScripts = [];
      },

      disableContextMenuHandler: function (event) {
        event.preventDefault();
        event.stopPropagation();
        return false;
      },

      isStandalonePWA: function () {
        return (
          global.matchMedia("(display-mode: standalone)").matches ||
          Boolean(global.navigator && global.navigator.standalone)
        );
      },

      prepare: function (settings) {
        webView.settings = settings || {};
        webView.javaScriptBridgeEnabled =
          webView.settings.javaScriptBridgeEnabled ?? true;

        const javaScriptBridgeOriginAllowList =
          webView.settings.javaScriptBridgeOriginAllowList;
        if (
          javaScriptBridgeOriginAllowList != null &&
          !javaScriptBridgeOriginAllowList.includes("*")
        ) {
          if (javaScriptBridgeOriginAllowList.length === 0) {
            webView.javaScriptBridgeEnabled = false;
          }
        }

        if (fullscreenListener) {
          document.removeEventListener("fullscreenchange", fullscreenListener);
        }
        fullscreenListener = function () {
          if (
            document.fullscreenElement &&
            document.fullscreenElement.id == iframeId
          ) {
            webView.isFullscreen = true;
            webView.emit("onEnterFullscreen", viewId);
          } else if (!document.fullscreenElement && webView.isFullscreen) {
            webView.isFullscreen = false;
            webView.emit("onExitFullscreen", viewId);
          } else {
            webView.isFullscreen = false;
          }
        };
        document.addEventListener("fullscreenchange", fullscreenListener);

        if (iframe != null) {
          webView.iframe = iframe;
          webView.iframeContainer = iframeContainer;

          if (loadListener) {
            iframe.removeEventListener("load", loadListener);
          }

          loadListener = function () {
            if (iframe.contentWindow == null) {
              return;
            }

            const userScriptsAtStart = webView.userScripts.filter(function (s) {
              return s.injectionTime === UserScriptInjectionTime.AT_DOCUMENT_START;
            });
            const userScriptsAtEnd = webView.userScripts.filter(function (s) {
              return s.injectionTime === UserScriptInjectionTime.AT_DOCUMENT_END;
            });

            // 1. Inject JS Bridge directly onto iframe.contentWindow
            try {
              let javaScriptBridgeEnabled = webView.javaScriptBridgeEnabled;
              if (javaScriptBridgeOriginAllowList != null) {
                javaScriptBridgeEnabled = javaScriptBridgeOriginAllowList
                  .map(function (rule) {
                    return new RegExp(rule);
                  })
                  .some(function (rx) {
                    return rx.test(iframe.contentWindow.location.origin);
                  });
              }

              if (javaScriptBridgeEnabled) {
                const javaScriptBridgeName =
                  webView.settings.javaScriptBridgeName || "pwa_inappwebview";

                iframe.contentWindow[javaScriptBridgeName] = {
                  callHandler: function () {
                    const handlerName = arguments[0];
                    const args = _Array_slice.call(arguments, 1);
                    let origin = "";
                    let requestUrl = "";
                    try {
                      origin = iframe.contentWindow.__sjOrigin || iframe.contentWindow.location.origin;
                    } catch (_) {}
                    try {
                      requestUrl = (iframe.contentWindow.__sjLoc && iframe.contentWindow.__sjLoc.href) || iframe.contentWindow.location.href;
                    } catch (_) {}

                    const handler = webView.javaScriptHandlers[handlerName];
                    const meta = {
                      origin: origin,
                      requestUrl: requestUrl,
                      isMainFrame: true,
                      _bridgeSecret: secret,
                      args: _JSON_stringify(args)
                    };

                    if (typeof handler === "function") {
                      return Promise.resolve(handler.apply(webView, args.concat([meta])));
                    }
                    return Promise.resolve(
                      webView.emit("onCallJsHandler", viewId, handlerName, meta)
                    );
                  }
                };
              }
            } catch (e) {
              console.log(e);
            }

            // 2. Run UserScripts (AT_DOCUMENT_START then AT_DOCUMENT_END)
            const allScripts = userScriptsAtStart.concat(userScriptsAtEnd);
            for (let i = 0; i < allScripts.length; i++) {
              const userScript = allScripts[i];
              let source = userScript.source;
              let ifStatement = "if (";

              if (
                userScript.allowedOriginRules != null &&
                !userScript.allowedOriginRules.includes("*")
              ) {
                if (userScript.allowedOriginRules.length === 0) {
                  source = "";
                } else {
                  let jsRegExpArray = "[";
                  for (let j = 0; j < userScript.allowedOriginRules.length; j++) {
                    const rule = userScript.allowedOriginRules[j];
                    if (jsRegExpArray.length > 1) {
                      jsRegExpArray += ",";
                    }
                    jsRegExpArray +=
                      "new RegExp('" + rule.replace(/'/g, "\\'") + "')";
                  }
                  jsRegExpArray += "]";
                  ifStatement +=
                    jsRegExpArray +
                    ".some(function(rx) { return rx.test(window.__sjOrigin || window.location.origin); })";
                }
              }

              if (source) {
                webView.evaluateJavascript(
                  ifStatement.length > 4
                    ? ifStatement + ") { " + source + " }"
                    : source
                );
              }
            }

            // 3. Notify load start
            let url = iframe.src;
            try {
              url = (iframe.contentWindow.__sjLoc && iframe.contentWindow.__sjLoc.href) || iframe.contentWindow.location.href;
            } catch (e) {
              console.log(e);
            }
            webView.emit("onLoadStart", viewId, url);

            // 4. Wrap console.*
            try {
              const oldLogs = {
                log: iframe.contentWindow.console.log,
                debug: iframe.contentWindow.console.debug,
                error: iframe.contentWindow.console.error,
                info: iframe.contentWindow.console.info,
                warn: iframe.contentWindow.console.warn
              };
              for (const k in oldLogs) {
                (function (oldLog) {
                  iframe.contentWindow.console[oldLog] = function () {
                    let message = "";
                    for (let i = 0; i < arguments.length; i++) {
                      message += (i === 0 ? "" : " ") + arguments[i];
                    }
                    oldLogs[oldLog].apply(iframe.contentWindow.console, arguments);
                    webView.emit("onConsoleMessage", viewId, oldLog, message);
                  };
                })(k);
              }
            } catch (e) {
              console.log(e);
            }

            // 5. Hook history, window.open/close/print, title, resize, scroll, focus/blur
            try {
              const originalPushState = iframe.contentWindow.history.pushState;
              iframe.contentWindow.history.pushState = function (
                state,
                unused,
                url2
              ) {
                originalPushState.call(
                  iframe.contentWindow.history,
                  state,
                  unused,
                  url2
                );
                let iframeUrl = iframe.src;
                try {
                  iframeUrl = (iframe.contentWindow.__sjLoc && iframe.contentWindow.__sjLoc.href) || iframe.contentWindow.location.href;
                } catch (e) {
                  console.log(e);
                }
                webView.emit("onUpdateVisitedHistory", viewId, iframeUrl);
              };

              const originalReplaceState =
                iframe.contentWindow.history.replaceState;
              iframe.contentWindow.history.replaceState = function (
                state,
                unused,
                url2
              ) {
                originalReplaceState.call(
                  iframe.contentWindow.history,
                  state,
                  unused,
                  url2
                );
                let iframeUrl = iframe.src;
                try {
                  iframeUrl = (iframe.contentWindow.__sjLoc && iframe.contentWindow.__sjLoc.href) || iframe.contentWindow.location.href;
                } catch (e) {
                  console.log(e);
                }
                webView.emit("onUpdateVisitedHistory", viewId, iframeUrl);
              };

              const originalClose = iframe.contentWindow.close;
              iframe.contentWindow.close = function () {
                originalClose.call(iframe.contentWindow);
                webView.emit("onCloseWindow", viewId);
              };

              const originalOpen = iframe.contentWindow.open;
              iframe.contentWindow.open = function (
                url2,
                target,
                windowFeatures
              ) {
                const newWindow = originalOpen.apply(
                  iframe.contentWindow,
                  arguments
                );
                Promise.resolve(
                  webView.emit(
                    "onCreateWindow",
                    viewId,
                    url2,
                    target,
                    windowFeatures
                  )
                ).then(function (handledByClient) {
                  if (handledByClient && newWindow) {
                    newWindow.close();
                  }
                });
                return newWindow;
              };

              const originalPrint = iframe.contentWindow.print;
              iframe.contentWindow.print = function () {
                let iframeUrl = iframe.src;
                try {
                  iframeUrl = (iframe.contentWindow.__sjLoc && iframe.contentWindow.__sjLoc.href) || iframe.contentWindow.location.href;
                } catch (e) {
                  console.log(e);
                }
                webView.emit("onPrintRequest", viewId, iframeUrl);
                originalPrint.call(iframe.contentWindow);
              };

              webView.functionMap = {
                "window.open": iframe.contentWindow.open
              };

              // Title tracking (disconnect previous observer on reload)
              if (titleObserver) {
                titleObserver.disconnect();
                titleObserver = null;
              }
              const initialTitle =
                iframe.contentDocument && iframe.contentDocument.title;
              const titleEl =
                iframe.contentDocument &&
                iframe.contentDocument.querySelector("title");
              webView.documentTitle = initialTitle;
              webView.emit("onTitleChanged", viewId, initialTitle);

              if (titleEl != null) {
                titleObserver = new MutationObserver(function (mutations) {
                  const title =
                    mutations[0].target.innerText ||
                    (iframe.contentDocument && iframe.contentDocument.title);
                  if (title != webView.documentTitle) {
                    webView.documentTitle = title;
                    webView.emit("onTitleChanged", viewId, title);
                  }
                });
                titleObserver.observe(titleEl, {
                  subtree: true,
                  characterData: true,
                  childList: true
                });
              }

              let oldPixelRatio = iframe.contentWindow.devicePixelRatio;
              iframe.contentWindow.addEventListener("resize", function () {
                const newPixelRatio = iframe.contentWindow.devicePixelRatio;
                if (newPixelRatio !== oldPixelRatio) {
                  webView.emit(
                    "onZoomScaleChanged",
                    viewId,
                    oldPixelRatio,
                    newPixelRatio
                  );
                  oldPixelRatio = newPixelRatio;
                }
              });

              iframe.contentWindow.addEventListener("popstate", function () {
                let iframeUrl = iframe.src;
                try {
                  iframeUrl = (iframe.contentWindow.__sjLoc && iframe.contentWindow.__sjLoc.href) || iframe.contentWindow.location.href;
                } catch (e) {
                  console.log(e);
                }
                webView.emit("onUpdateVisitedHistory", viewId, iframeUrl);
              });

              iframe.contentWindow.addEventListener("scroll", function () {
                let x = 0;
                let y = 0;
                try {
                  x = iframe.contentWindow.scrollX;
                  y = iframe.contentWindow.scrollY;
                } catch (e) {
                  console.log(e);
                }
                webView.emit("onScrollChanged", viewId, x, y);
              });

              iframe.contentWindow.addEventListener("focus", function () {
                webView.emit("onWindowFocus", viewId);
              });

              iframe.contentWindow.addEventListener("blur", function () {
                webView.emit("onWindowBlur", viewId);
              });
            } catch (e) {
              console.log(e);
            }

            // 6. Apply initial settings
            try {
              if (webView.settings.javaScriptCanOpenWindowsAutomatically === false) {
                iframe.contentWindow.open = function () {
                  throw new Error("JavaScript cannot open windows automatically");
                };
              }
              if (
                webView.settings.verticalScrollBarEnabled === false &&
                webView.settings.horizontalScrollBarEnabled === false
              ) {
                const style =
                  iframe.contentDocument &&
                  iframe.contentDocument.createElement("style");
                if (style != null) {
                  style.id =
                    "settings.verticalScrollBarEnabled-settings.horizontalScrollBarEnabled";
                  style.innerHTML =
                    "body::-webkit-scrollbar { width: 0px; height: 0px; }";
                  iframe.contentDocument.head.append(style);
                }
              }
              if (webView.settings.disableVerticalScroll) {
                const style =
                  iframe.contentDocument &&
                  iframe.contentDocument.createElement("style");
                if (style != null) {
                  style.id = "settings.disableVerticalScroll";
                  style.innerHTML = "body { overflow-y: hidden; }";
                  iframe.contentDocument.head.append(style);
                }
              }
              if (webView.settings.disableHorizontalScroll) {
                const style =
                  iframe.contentDocument &&
                  iframe.contentDocument.createElement("style");
                if (style != null) {
                  style.id = "settings.disableHorizontalScroll";
                  style.innerHTML = "body { overflow-x: hidden; }";
                  iframe.contentDocument.head.append(style);
                }
              }
              if (webView.settings.disableContextMenu) {
                iframe.contentWindow.addEventListener(
                  "contextmenu",
                  webView.disableContextMenuHandler
                );
              }
            } catch (e) {
              console.log(e);
            }

            // 7. Notify load stop & dispatch ready event inside iframe
            webView.emit("onLoadStop", viewId, url);
            try {
              iframe.contentWindow.dispatchEvent(
                new Event("pwaInAppWebViewPlatformReady")
              );
            } catch (e) {
              console.log(e);
            }
          };

          iframe.addEventListener("load", loadListener);
        }
      },

      setSettings: function (newSettings) {
        const iframe2 = webView.iframe;
        if (iframe2 == null) return;

        try {
          if (
            webView.settings.javaScriptCanOpenWindowsAutomatically !=
            newSettings.javaScriptCanOpenWindowsAutomatically
          ) {
            if (newSettings.javaScriptCanOpenWindowsAutomatically === false) {
              iframe2.contentWindow.open = function () {
                throw new Error("JavaScript cannot open windows automatically");
              };
            } else if (webView.functionMap["window.open"]) {
              iframe2.contentWindow.open = webView.functionMap["window.open"];
            }
          }

          if (
            webView.settings.verticalScrollBarEnabled !=
              newSettings.verticalScrollBarEnabled ||
            webView.settings.horizontalScrollBarEnabled !=
              newSettings.horizontalScrollBarEnabled
          ) {
            const styleId =
              "settings.verticalScrollBarEnabled-settings.horizontalScrollBarEnabled";
            if (
              newSettings.verticalScrollBarEnabled === false &&
              newSettings.horizontalScrollBarEnabled === false
            ) {
              if (
                iframe2.contentDocument &&
                !iframe2.contentDocument.getElementById(styleId)
              ) {
                const style = iframe2.contentDocument.createElement("style");
                style.id = styleId;
                style.innerHTML =
                  "body::-webkit-scrollbar { width: 0px; height: 0px; }";
                iframe2.contentDocument.head.append(style);
              }
            } else {
              const styleElement =
                iframe2.contentDocument &&
                iframe2.contentDocument.getElementById(styleId);
              if (styleElement) styleElement.remove();
            }
          }

          if (
            webView.settings.disableVerticalScroll !=
            newSettings.disableVerticalScroll
          ) {
            const styleId = "settings.disableVerticalScroll";
            if (newSettings.disableVerticalScroll) {
              const style =
                iframe2.contentDocument &&
                iframe2.contentDocument.createElement("style");
              if (style != null) {
                style.id = styleId;
                style.innerHTML = "body { overflow-y: hidden; }";
                iframe2.contentDocument.head.append(style);
              }
            } else {
              const styleElement =
                iframe2.contentDocument &&
                iframe2.contentDocument.getElementById(styleId);
              if (styleElement) styleElement.remove();
            }
          }

          if (
            webView.settings.disableHorizontalScroll !=
            newSettings.disableHorizontalScroll
          ) {
            const styleId = "settings.disableHorizontalScroll";
            if (newSettings.disableHorizontalScroll) {
              const style =
                iframe2.contentDocument &&
                iframe2.contentDocument.createElement("style");
              if (style != null) {
                style.id = styleId;
                style.innerHTML = "body { overflow-x: hidden; }";
                iframe2.contentDocument.head.append(style);
              }
            } else {
              const styleElement =
                iframe2.contentDocument &&
                iframe2.contentDocument.getElementById(styleId);
              if (styleElement) styleElement.remove();
            }
          }

          if (
            webView.settings.disableContextMenu != newSettings.disableContextMenu
          ) {
            if (newSettings.disableContextMenu) {
              iframe2.contentWindow &&
                iframe2.contentWindow.addEventListener(
                  "contextmenu",
                  webView.disableContextMenuHandler
                );
            } else {
              iframe2.contentWindow &&
                iframe2.contentWindow.removeEventListener(
                  "contextmenu",
                  webView.disableContextMenuHandler
                );
            }
          }
        } catch (e) {
          console.log(e);
        }

        webView.settings = Object.assign({}, webView.settings, newSettings);
      },

      reload: function () {
        const iframe2 = webView.iframe;
        if (iframe2 != null && iframe2.contentWindow != null) {
          try {
            iframe2.contentWindow.location.reload();
          } catch (e) {
            console.log(e);
            iframe2.contentWindow.location.href = iframe2.src;
          }
        }
      },

      goBack: function () {
        const iframe2 = webView.iframe;
        if (iframe2 != null) {
          try {
            iframe2.contentWindow && iframe2.contentWindow.history.back();
          } catch (e) {
            console.log(e);
          }
        }
      },

      goForward: function () {
        const iframe2 = webView.iframe;
        if (iframe2 != null) {
          try {
            iframe2.contentWindow && iframe2.contentWindow.history.forward();
          } catch (e) {
            console.log(e);
          }
        }
      },

      goBackOrForward: function (steps) {
        const iframe2 = webView.iframe;
        if (iframe2 != null) {
          try {
            iframe2.contentWindow && iframe2.contentWindow.history.go(steps);
          } catch (e) {
            console.log(e);
          }
        }
      },

      evaluateJavascript: function (source) {
        const iframe2 = webView.iframe;
        let result = null;
        if (iframe2 != null) {
          try {
            result = JSON.stringify(
              iframe2.contentWindow && iframe2.contentWindow.eval(source)
            );
          } catch (e) {}
        }
        return result;
      },

      stopLoading: function () {
        const iframe2 = webView.iframe;
        if (iframe2 != null) {
          try {
            iframe2.contentWindow && iframe2.contentWindow.stop();
          } catch (e) {
            console.log(e);
          }
        }
      },

      getUrl: function () {
        const iframe2 = webView.iframe;
        let url = iframe2 ? iframe2.src : null;
        try {
          if (iframe2 && iframe2.contentWindow) {
            url = (iframe2.contentWindow.__sjLoc && iframe2.contentWindow.__sjLoc.href) || iframe2.contentWindow.location.href;
          }
        } catch (e) {
          console.log(e);
        }
        return url;
      },

      getTitle: function () {
        const iframe2 = webView.iframe;
        let title = null;
        try {
          title =
            iframe2 && iframe2.contentDocument
              ? iframe2.contentDocument.title
              : null;
        } catch (e) {
          console.log(e);
        }
        return title;
      },

      injectJavascriptFileFromUrl: function (urlFile, scriptHtmlTagAttributes) {
        const iframe2 = webView.iframe;
        const attrs = scriptHtmlTagAttributes || {};
        try {
          const d = iframe2 && iframe2.contentDocument;
          if (d == null) return;
          const script = d.createElement("script");
          for (const key of Object.keys(attrs)) {
            if (attrs[key] != null) {
              script[key] = attrs[key];
            }
          }
          if (script.id != null) {
            script.onload = function () {
              webView.emit("onInjectedScriptLoaded", webView.viewId, script.id);
            };
            script.onerror = function () {
              webView.emit("onInjectedScriptError", webView.viewId, script.id);
            };
          }
          script.src = urlFile;
          if (d.body != null) {
            d.body.appendChild(script);
          }
        } catch (e) {
          console.log(e);
        }
      },

      injectCSSCode: function (source) {
        const iframe2 = webView.iframe;
        try {
          const d = iframe2 && iframe2.contentDocument;
          if (d == null) return;
          const style = d.createElement("style");
          style.innerHTML = source;
          if (d.head != null) {
            d.head.appendChild(style);
          }
        } catch (e) {
          console.log(e);
        }
      },

      injectCSSFileFromUrl: function (urlFile, cssLinkHtmlTagAttributes) {
        const iframe2 = webView.iframe;
        const attrs = cssLinkHtmlTagAttributes || {};
        try {
          const d = iframe2 && iframe2.contentDocument;
          if (d == null) return;
          const link = d.createElement("link");
          for (const key of Object.keys(attrs)) {
            if (attrs[key] != null) {
              link[key] = attrs[key];
            }
          }
          link.type = "text/css";
          const alternateStylesheet = attrs.alternateStylesheet
            ? "alternate "
            : "";
          link.rel = alternateStylesheet + "stylesheet";
          link.href = urlFile;
          if (d.head != null) {
            d.head.appendChild(link);
          }
        } catch (e) {
          console.log(e);
        }
      },

      scrollTo: function (x, y, animated) {
        const iframe2 = webView.iframe;
        try {
          if (iframe2 && iframe2.contentWindow) {
            if (animated) {
              iframe2.contentWindow.scrollTo({
                top: y,
                left: x,
                behavior: "smooth"
              });
            } else {
              iframe2.contentWindow.scrollTo(x, y);
            }
          }
        } catch (e) {
          console.log(e);
        }
      },

      scrollBy: function (x, y, animated) {
        const iframe2 = webView.iframe;
        try {
          if (iframe2 && iframe2.contentWindow) {
            if (animated) {
              iframe2.contentWindow.scrollBy({
                top: y,
                left: x,
                behavior: "smooth"
              });
            } else {
              iframe2.contentWindow.scrollBy(x, y);
            }
          }
        } catch (e) {
          console.log(e);
        }
      },

      printCurrentPage: function () {
        const iframe2 = webView.iframe;
        try {
          iframe2 && iframe2.contentWindow && iframe2.contentWindow.print();
        } catch (e) {
          console.log(e);
        }
      },

      getContentHeight: function () {
        const iframe2 = webView.iframe;
        try {
          return (
            iframe2 &&
            iframe2.contentDocument &&
            iframe2.contentDocument.documentElement.scrollHeight
          );
        } catch (e) {
          console.log(e);
        }
        return null;
      },

      getContentWidth: function () {
        const iframe2 = webView.iframe;
        try {
          return (
            iframe2 &&
            iframe2.contentDocument &&
            iframe2.contentDocument.documentElement.scrollWidth
          );
        } catch (e) {
          console.log(e);
        }
        return null;
      },

      getSelectedText: function () {
        const iframe2 = webView.iframe;
        try {
          const w = iframe2 && iframe2.contentWindow;
          if (w == null) return null;
          if (w.getSelection) {
            return w.getSelection().toString();
          } else if (w.document.getSelection) {
            return w.document.getSelection().toString();
          } else if (w.document.selection) {
            return w.document.selection.createRange().text;
          }
        } catch (e) {
          console.log(e);
        }
        return null;
      },

      getScrollX: function () {
        const iframe2 = webView.iframe;
        try {
          return iframe2 && iframe2.contentWindow
            ? iframe2.contentWindow.scrollX
            : null;
        } catch (e) {
          console.log(e);
        }
        return null;
      },

      getScrollY: function () {
        const iframe2 = webView.iframe;
        try {
          return iframe2 && iframe2.contentWindow
            ? iframe2.contentWindow.scrollY
            : null;
        } catch (e) {
          console.log(e);
        }
        return null;
      },

      isSecureContext: function () {
        const iframe2 = webView.iframe;
        try {
          return (
            (iframe2 &&
              iframe2.contentWindow &&
              iframe2.contentWindow.isSecureContext) ??
            false
          );
        } catch (e) {
          console.log(e);
        }
        return false;
      },

      canScrollVertically: function () {
        const iframe2 = webView.iframe;
        try {
          return (
            ((iframe2 &&
              iframe2.contentDocument &&
              iframe2.contentDocument.body.scrollHeight) ??
              0) >
            ((iframe2 &&
              iframe2.contentWindow &&
              iframe2.contentWindow.innerHeight) ??
              0)
          );
        } catch (e) {
          console.log(e);
        }
        return false;
      },

      canScrollHorizontally: function () {
        const iframe2 = webView.iframe;
        try {
          return (
            ((iframe2 &&
              iframe2.contentDocument &&
              iframe2.contentDocument.body.scrollWidth) ??
              0) >
            ((iframe2 &&
              iframe2.contentWindow &&
              iframe2.contentWindow.innerWidth) ??
              0)
          );
        } catch (e) {
          console.log(e);
        }
        return false;
      },

      getSize: function () {
        const container = webView.iframeContainer;
        let width = 0;
        let height = 0;
        if (container != null) {
          if (
            container.style.width != null &&
            container.style.width !== "" &&
            container.style.width.indexOf("px") > 0
          ) {
            width = parseFloat(container.style.width);
          }
          if (width == null || width === 0) {
            width = container.getBoundingClientRect().width;
          }
          if (
            container.style.height != null &&
            container.style.height !== "" &&
            container.style.height.indexOf("px") > 0
          ) {
            height = parseFloat(container.style.height);
          }
          if (height == null || height === 0) {
            height = container.getBoundingClientRect().height;
          }
        }
        return { width: width, height: height };
      },

      destroy: function () {
        if (titleObserver) {
          titleObserver.disconnect();
          titleObserver = null;
        }
        if (fullscreenListener) {
          document.removeEventListener("fullscreenchange", fullscreenListener);
          fullscreenListener = null;
        }
        if (loadListener && webView.iframe) {
          webView.iframe.removeEventListener("load", loadListener);
          loadListener = null;
        }
        webView.listeners = {};
        webView.javaScriptHandlers = {};
      }
    };

    return webView;
  }

  global.PWAInAppWebView = {
    UserScriptInjectionTime: UserScriptInjectionTime,
    create: createPWAInAppWebView,
    getCookieExpirationDate: function (timestamp) {
      return new Date(timestamp).toUTCString();
    }
  };
})(window);
