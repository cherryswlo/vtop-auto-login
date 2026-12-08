// VTOP Auto Login - reads VTOP's built-in 6-character captcha.
// Runs the small neural network in captcha-model.js (trained with tools/captcha-model) in plain
// JavaScript: a few convolution layers, then CTC decoding. No libraries, no network calls.

var VALCaptcha = (function () {
  var net = null;

  function base64Bytes(str) {
    var bin = atob(str);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  // Unpack the int8 weights (one scale per output channel) into float arrays, once.
  function load() {
    if (net) return net;
    var M = VAL_CAPTCHA_MODEL;
    var F = new Float32Array(base64Bytes(M.floats).buffer);
    var I = new Int8Array(base64Bytes(M.ints).buffer);
    net = M.layers.map(function (L) {
      var cout = L.shape[0];
      var per = 1;
      for (var k = 1; k < L.shape.length; k++) per *= L.shape[k];
      var w = new Float32Array(cout * per);
      for (var o = 0; o < cout; o++) {
        var s = F[L.f + o];
        for (var j = 0; j < per; j++) w[o * per + j] = I[L.i + o * per + j] * s;
      }
      return { kind: L.kind, shape: L.shape, pool: L.pool, w: w, b: F.slice(L.f + cout, L.f + 2 * cout) };
    });
    return net;
  }

  // 3x3 convolution, padding 1, then ReLU. x is C x H x W.
  function conv2d(x, C, H, W, L) {
    var O = L.shape[0], w = L.w, b = L.b, HW = H * W;
    var out = new Float32Array(O * HW);
    for (var o = 0; o < O; o++) {
      var ob = o * HW;
      for (var p = 0; p < HW; p++) out[ob + p] = b[o];
      for (var c = 0; c < C; c++) {
        var xb = c * HW, wb = (o * C + c) * 9;
        for (var ky = 0; ky < 3; ky++) {
          var dy = ky - 1, y0 = dy < 0 ? 1 : 0, y1 = dy > 0 ? H - 1 : H;
          for (var kx = 0; kx < 3; kx++) {
            var wv = w[wb + ky * 3 + kx];
            if (wv === 0) continue;
            var dx = kx - 1, x0 = dx < 0 ? 1 : 0, x1 = dx > 0 ? W - 1 : W;
            for (var y = y0; y < y1; y++) {
              var orow = ob + y * W, irow = xb + (y + dy) * W + dx;
              for (var xx = x0; xx < x1; xx++) out[orow + xx] += wv * x[irow + xx];
            }
          }
        }
      }
      for (var q = ob; q < ob + HW; q++) if (out[q] < 0) out[q] = 0;
    }
    return out;
  }

  function maxPool(x, C, H, W, kh, kw) {
    var OH = Math.floor(H / kh), OW = Math.floor(W / kw);
    var out = new Float32Array(C * OH * OW);
    for (var c = 0; c < C; c++)
      for (var y = 0; y < OH; y++)
        for (var xx = 0; xx < OW; xx++) {
          var m = -Infinity;
          for (var i = 0; i < kh; i++)
            for (var j = 0; j < kw; j++) {
              var v = x[(c * H + y * kh + i) * W + xx * kw + j];
              if (v > m) m = v;
            }
          out[(c * OH + y) * OW + xx] = m;
        }
    return out;
  }

  // 1-D convolution over columns. x is Cin x T. Optional ReLU.
  function conv1d(x, Cin, T, L, relu) {
    var O = L.shape[0], K = L.shape[2], pad = (K - 1) >> 1, w = L.w, b = L.b;
    var out = new Float32Array(O * T);
    for (var o = 0; o < O; o++) {
      for (var t = 0; t < T; t++) {
        var s = b[o];
        for (var c = 0; c < Cin; c++) {
          var wb = (o * Cin + c) * K, xb = c * T;
          for (var k = 0; k < K; k++) {
            var tt = t + k - pad;
            if (tt >= 0 && tt < T) s += w[wb + k] * x[xb + tt];
          }
        }
        out[o * T + t] = relu && s < 0 ? 0 : s;
      }
    }
    return out;
  }

  // rgba: Uint8ClampedArray of a 200x40 image. Returns { text, confidence }.
  function readPixels(rgba, width, height) {
    var M = VAL_CAPTCHA_MODEL, layers = load();
    var H = M.height, W = M.width;
    if (width !== W || height !== H) throw new Error("expected " + W + "x" + H + " pixels");
    var x = new Float32Array(3 * H * W);
    for (var p = 0; p < H * W; p++) {
      x[p] = rgba[p * 4] / 255;
      x[H * W + p] = rgba[p * 4 + 1] / 255;
      x[2 * H * W + p] = rgba[p * 4 + 2] / 255;
    }
    var C = 3, h = H, w = W;
    var li = 0;
    for (; li < layers.length && layers[li].kind === "conv2d"; li++) {
      var L = layers[li];
      x = conv2d(x, C, h, w, L);
      C = L.shape[0];
      if (L.pool) {
        x = maxPool(x, C, h, w, L.pool[0], L.pool[1]);
        h = Math.floor(h / L.pool[0]);
        w = Math.floor(w / L.pool[1]);
      }
    }
    // C x h x w is already laid out as (C*h) x w, matching the model's reshape.
    var Cin = C * h, T = w;
    for (; li < layers.length; li++) {
      var last = li === layers.length - 1;
      x = conv1d(x, Cin, T, layers[li], !last);
      Cin = layers[li].shape[0];
    }
    // Greedy CTC decode: best class per column, drop repeats and blanks (class 0).
    // Confidence = the weakest character's best column probability.
    var text = "", confs = [], prev = 0;
    for (var t = 0; t < T; t++) {
      var best = 0, bestV = -Infinity, sum = 0;
      for (var k = 0; k < Cin; k++) if (x[k * T + t] > bestV) { bestV = x[k * T + t]; best = k; }
      for (var k2 = 0; k2 < Cin; k2++) sum += Math.exp(x[k2 * T + t] - bestV);
      if (best !== 0 && best !== prev) {
        text += M.alphabet[best - 1];
        confs.push(1 / sum);
      } else if (best !== 0) {
        confs[confs.length - 1] = Math.max(confs[confs.length - 1], 1 / sum);
      }
      prev = best;
    }
    return { text: text, confidence: confs.length ? Math.min.apply(null, confs) : 0 };
  }

  // img: a loaded <img> (VTOP's captcha is a data: URL, so the canvas isn't tainted).
  function read(img) {
    var M = VAL_CAPTCHA_MODEL;
    var canvas = document.createElement("canvas");
    canvas.width = M.width;
    canvas.height = M.height;
    var ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, M.width, M.height);
    ctx.drawImage(img, 0, 0, M.width, M.height);
    return readPixels(ctx.getImageData(0, 0, M.width, M.height).data, M.width, M.height);
  }

  return { read: read, readPixels: readPixels };
})();

if (typeof module !== "undefined") module.exports = VALCaptcha;
