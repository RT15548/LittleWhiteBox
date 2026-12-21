(function() {
	var T = Uint8Array, q = Uint16Array, ke = Int32Array, we = new T([
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		1,
		1,
		1,
		1,
		2,
		2,
		2,
		2,
		3,
		3,
		3,
		3,
		4,
		4,
		4,
		4,
		5,
		5,
		5,
		5,
		0,
		0,
		0,
		0
	]), Se = new T([
		0,
		0,
		0,
		0,
		1,
		1,
		2,
		2,
		3,
		3,
		4,
		4,
		5,
		5,
		6,
		6,
		7,
		7,
		8,
		8,
		9,
		9,
		10,
		10,
		11,
		11,
		12,
		12,
		13,
		13,
		0,
		0
	]), Pe = new T([
		16,
		17,
		18,
		0,
		8,
		7,
		9,
		6,
		10,
		5,
		11,
		4,
		12,
		3,
		13,
		2,
		14,
		1,
		15
	]), Fe = function(e, r) {
		for (var t = new q(31), n = 0; n < 31; ++n) t[n] = r += 1 << e[n - 1];
		for (var a = new ke(t[30]), n = 1; n < 30; ++n) for (var o = t[n]; o < t[n + 1]; ++o) a[o] = o - t[n] << 5 | n;
		return {
			b: t,
			r: a
		};
	}, Le = Fe(we, 2), Ue = Le.b, ze = Le.r;
	Ue[28] = 258, ze[258] = 28;
	for (var De = Fe(Se, 0), vr = De.b, We = De.r, Ce = new q(32768), $ = 0; $ < 32768; ++$) {
		var te = ($ & 43690) >> 1 | ($ & 21845) << 1;
		te = (te & 52428) >> 2 | (te & 13107) << 2, te = (te & 61680) >> 4 | (te & 3855) << 4, Ce[$] = ((te & 65280) >> 8 | (te & 255) << 8) >> 1;
	}
	for (var Z = (function(e, r, t) {
		for (var n = e.length, a = 0, o = new q(r); a < n; ++a) e[a] && ++o[e[a] - 1];
		var u = new q(r);
		for (a = 1; a < r; ++a) u[a] = u[a - 1] + o[a - 1] << 1;
		var h;
		if (t) {
			h = new q(1 << r);
			var y = 15 - r;
			for (a = 0; a < n; ++a) if (e[a]) for (var g = a << 4 | e[a], i = r - e[a], c = u[e[a] - 1]++ << i, d = c | (1 << i) - 1; c <= d; ++c) h[Ce[c] >> y] = g;
		} else for (h = new q(n), a = 0; a < n; ++a) e[a] && (h[a] = Ce[u[e[a] - 1]++] >> 15 - e[a]);
		return h;
	}), ne = new T(288), $ = 0; $ < 144; ++$) ne[$] = 8;
	for (var $ = 144; $ < 256; ++$) ne[$] = 9;
	for (var $ = 256; $ < 280; ++$) ne[$] = 7;
	for (var $ = 280; $ < 288; ++$) ne[$] = 8;
	for (var fe = new T(32), $ = 0; $ < 32; ++$) fe[$] = 5;
	var gr = Z(ne, 9, 0), pr = Z(ne, 9, 1), yr = Z(fe, 5, 0), mr = Z(fe, 5, 1), Oe = function(e) {
		for (var r = e[0], t = 1; t < e.length; ++t) e[t] > r && (r = e[t]);
		return r;
	}, G = function(e, r, t) {
		var n = r / 8 | 0;
		return (e[n] | e[n + 1] << 8) >> (r & 7) & t;
	}, Ee = function(e, r) {
		var t = r / 8 | 0;
		return (e[t] | e[t + 1] << 8 | e[t + 2] << 16) >> (r & 7);
	}, be = function(e) {
		return (e + 7) / 8 | 0;
	}, he = function(e, r, t) {
		return (r == null || r < 0) && (r = 0), (t == null || t > e.length) && (t = e.length), new T(e.subarray(r, t));
	}, dr = [
		"unexpected EOF",
		"invalid block type",
		"invalid length/literal",
		"invalid distance",
		"stream finished",
		"no stream handler",
		,
		"no callback",
		"invalid UTF-8 data",
		"extra field too long",
		"date not in range 1980-2099",
		"filename too long",
		"stream finishing",
		"invalid zip data"
	], J = function(e, r, t) {
		var n = new Error(r || dr[e]);
		if (n.code = e, Error.captureStackTrace && Error.captureStackTrace(n, J), !t) throw n;
		return n;
	}, wr = function(e, r, t, n) {
		var a = e.length, o = n ? n.length : 0;
		if (!a || r.f && !r.l) return t || new T(0);
		var u = !t, h = u || r.i != 2, y = r.i;
		u && (t = new T(a * 3));
		var g = function(de) {
			var oe = t.length;
			if (de > oe) {
				var le = new T(Math.max(oe * 2, de));
				le.set(t), t = le;
			}
		}, i = r.f || 0, c = r.p || 0, d = r.b || 0, z = r.l, O = r.d, A = r.m, M = r.n, j = a * 8;
		do {
			if (!z) {
				i = G(e, c, 1);
				var D = G(e, c + 1, 3);
				if (c += 3, D) if (D == 1) z = pr, O = mr, A = 9, M = 5;
				else if (D == 2) {
					var N = G(e, c, 31) + 257, E = G(e, c + 10, 15) + 4, s = N + G(e, c + 5, 31) + 1;
					c += 14;
					for (var l = new T(s), m = new T(19), v = 0; v < E; ++v) m[Pe[v]] = G(e, c + v * 3, 7);
					c += E * 3;
					for (var w = Oe(m), p = (1 << w) - 1, _ = Z(m, w, 1), v = 0; v < s;) {
						var f = _[G(e, c, p)];
						c += f & 15;
						var x = f >> 4;
						if (x < 16) l[v++] = x;
						else {
							var S = 0, k = 0;
							for (x == 16 ? (k = 3 + G(e, c, 3), c += 2, S = l[v - 1]) : x == 17 ? (k = 3 + G(e, c, 7), c += 3) : x == 18 && (k = 11 + G(e, c, 127), c += 7); k--;) l[v++] = S;
						}
					}
					var I = l.subarray(0, N), b = l.subarray(N);
					A = Oe(I), M = Oe(b), z = Z(I, A, 1), O = Z(b, M, 1);
				} else J(1);
				else {
					var x = be(c) + 4, R = e[x - 4] | e[x - 3] << 8, C = x + R;
					if (C > a) {
						y && J(0);
						break;
					}
					h && g(d + R), t.set(e.subarray(x, C), d), r.b = d += R, r.p = c = C * 8, r.f = i;
					continue;
				}
				if (c > j) {
					y && J(0);
					break;
				}
			}
			h && g(d + 131072);
			for (var V = (1 << A) - 1, P = (1 << M) - 1, W = c;; W = c) {
				var S = z[Ee(e, c) & V], F = S >> 4;
				if (c += S & 15, c > j) {
					y && J(0);
					break;
				}
				if (S || J(2), F < 256) t[d++] = F;
				else if (F == 256) {
					W = c, z = null;
					break;
				} else {
					var L = F - 254;
					if (F > 264) {
						var v = F - 257, B = we[v];
						L = G(e, c, (1 << B) - 1) + Ue[v], c += B;
					}
					var K = O[Ee(e, c) & P], Q = K >> 4;
					K || J(3), c += K & 15;
					var b = vr[Q];
					if (Q > 3) {
						var B = Se[Q];
						b += Ee(e, c) & (1 << B) - 1, c += B;
					}
					if (c > j) {
						y && J(0);
						break;
					}
					h && g(d + 131072);
					var se = d + L;
					if (d < b) {
						var me = o - b, _e = Math.min(b, se);
						for (me + d < 0 && J(3); d < _e; ++d) t[d] = n[me + d];
					}
					for (; d < se; ++d) t[d] = t[d - b];
				}
			}
			r.l = z, r.p = W, r.b = d, r.f = i, z && (i = 1, r.m = A, r.d = O, r.n = M);
		} while (!i);
		return d != t.length && u ? he(t, 0, d) : t.subarray(0, d);
	}, re = function(e, r, t) {
		t <<= r & 7;
		var n = r / 8 | 0;
		e[n] |= t, e[n + 1] |= t >> 8;
	}, ce = function(e, r, t) {
		t <<= r & 7;
		var n = r / 8 | 0;
		e[n] |= t, e[n + 1] |= t >> 8, e[n + 2] |= t >> 16;
	}, Ie = function(e, r) {
		for (var t = [], n = 0; n < e.length; ++n) e[n] && t.push({
			s: n,
			f: e[n]
		});
		var a = t.length, o = t.slice();
		if (!a) return {
			t: Ke,
			l: 0
		};
		if (a == 1) {
			var u = new T(t[0].s + 1);
			return u[t[0].s] = 1, {
				t: u,
				l: 1
			};
		}
		t.sort(function(C, N) {
			return C.f - N.f;
		}), t.push({
			s: -1,
			f: 25001
		});
		var h = t[0], y = t[1], g = 0, i = 1, c = 2;
		for (t[0] = {
			s: -1,
			f: h.f + y.f,
			l: h,
			r: y
		}; i != a - 1;) h = t[t[g].f < t[c].f ? g++ : c++], y = t[g != i && t[g].f < t[c].f ? g++ : c++], t[i++] = {
			s: -1,
			f: h.f + y.f,
			l: h,
			r: y
		};
		for (var d = o[0].s, n = 1; n < a; ++n) o[n].s > d && (d = o[n].s);
		var z = new q(d + 1), O = Be(t[i - 1], z, 0);
		if (O > r) {
			var n = 0, A = 0, M = O - r, j = 1 << M;
			for (o.sort(function(N, E) {
				return z[E.s] - z[N.s] || N.f - E.f;
			}); n < a; ++n) {
				var D = o[n].s;
				if (z[D] > r) A += j - (1 << O - z[D]), z[D] = r;
				else break;
			}
			for (A >>= M; A > 0;) {
				var x = o[n].s;
				z[x] < r ? A -= 1 << r - z[x]++ - 1 : ++n;
			}
			for (; n >= 0 && A; --n) {
				var R = o[n].s;
				z[R] == r && (--z[R], ++A);
			}
			O = r;
		}
		return {
			t: new T(z),
			l: O
		};
	}, Be = function(e, r, t) {
		return e.s == -1 ? Math.max(Be(e.l, r, t + 1), Be(e.r, r, t + 1)) : r[e.s] = t;
	}, He = function(e) {
		for (var r = e.length; r && !e[--r];);
		for (var t = new q(++r), n = 0, a = e[0], o = 1, u = function(y) {
			t[n++] = y;
		}, h = 1; h <= r; ++h) if (e[h] == a && h != r) ++o;
		else {
			if (!a && o > 2) {
				for (; o > 138; o -= 138) u(32754);
				o > 2 && (u(o > 10 ? o - 11 << 5 | 28690 : o - 3 << 5 | 12305), o = 0);
			} else if (o > 3) {
				for (u(a), --o; o > 6; o -= 6) u(8304);
				o > 2 && (u(o - 3 << 5 | 8208), o = 0);
			}
			for (; o--;) u(a);
			o = 1, a = e[h];
		}
		return {
			c: t.subarray(0, n),
			n: r
		};
	}, ue = function(e, r) {
		for (var t = 0, n = 0; n < r.length; ++n) t += e[n] * r[n];
		return t;
	}, Je = function(e, r, t) {
		var n = t.length, a = be(r + 2);
		e[a] = n & 255, e[a + 1] = n >> 8, e[a + 2] = e[a] ^ 255, e[a + 3] = e[a + 1] ^ 255;
		for (var o = 0; o < n; ++o) e[a + o + 4] = t[o];
		return (a + 4 + n) * 8;
	}, Ve = function(e, r, t, n, a, o, u, h, y, g, i) {
		re(r, i++, t), ++a[256];
		for (var c = Ie(a, 15), d = c.t, z = c.l, O = Ie(o, 15), A = O.t, M = O.l, j = He(d), D = j.c, x = j.n, R = He(A), C = R.c, N = R.n, E = new q(19), s = 0; s < D.length; ++s) ++E[D[s] & 31];
		for (var s = 0; s < C.length; ++s) ++E[C[s] & 31];
		for (var l = Ie(E, 7), m = l.t, v = l.l, w = 19; w > 4 && !m[Pe[w - 1]]; --w);
		var p = g + 5 << 3, _ = ue(a, ne) + ue(o, fe) + u, f = ue(a, d) + ue(o, A) + u + 14 + 3 * w + ue(E, m) + 2 * E[16] + 3 * E[17] + 7 * E[18];
		if (y >= 0 && p <= _ && p <= f) return Je(r, i, e.subarray(y, y + g));
		var S, k, I, b;
		if (re(r, i, 1 + (f < _)), i += 2, f < _) {
			S = Z(d, z, 0), k = d, I = Z(A, M, 0), b = A;
			var V = Z(m, v, 0);
			re(r, i, x - 257), re(r, i + 5, N - 1), re(r, i + 10, w - 4), i += 14;
			for (var s = 0; s < w; ++s) re(r, i + 3 * s, m[Pe[s]]);
			i += 3 * w;
			for (var P = [D, C], W = 0; W < 2; ++W) for (var F = P[W], s = 0; s < F.length; ++s) {
				var L = F[s] & 31;
				re(r, i, V[L]), i += m[L], L > 15 && (re(r, i, F[s] >> 5 & 127), i += F[s] >> 12);
			}
		} else S = gr, k = ne, I = yr, b = fe;
		for (var s = 0; s < h; ++s) {
			var B = n[s];
			if (B > 255) {
				var L = B >> 18 & 31;
				ce(r, i, S[L + 257]), i += k[L + 257], L > 7 && (re(r, i, B >> 23 & 31), i += we[L]);
				var K = B & 31;
				ce(r, i, I[K]), i += b[K], K > 3 && (ce(r, i, B >> 5 & 8191), i += Se[K]);
			} else ce(r, i, S[B]), i += k[B];
		}
		return ce(r, i, S[256]), i + k[256];
	}, Sr = new ke([
		65540,
		131080,
		131088,
		131104,
		262176,
		1048704,
		1048832,
		2114560,
		2117632
	]), Ke = new T(0), Ar = function(e, r, t, n, a, o) {
		var u = o.z || e.length, h = new T(n + u + 5 * (1 + Math.ceil(u / 7e3)) + a), y = h.subarray(n, h.length - a), g = o.l, i = (o.r || 0) & 7;
		if (r) {
			i && (y[0] = o.r >> 3);
			for (var c = Sr[r - 1], d = c >> 13, z = c & 8191, O = (1 << t) - 1, A = o.p || new q(32768), M = o.h || new q(O + 1), j = Math.ceil(t / 3), D = 2 * j, x = function(le) {
				return (e[le] ^ e[le + 1] << j ^ e[le + 2] << D) & O;
			}, R = new ke(25e3), C = new q(288), N = new q(32), E = 0, s = 0, l = o.i || 0, m = 0, v = o.w || 0, w = 0; l + 2 < u; ++l) {
				var p = x(l), _ = l & 32767, f = M[p];
				if (A[_] = f, M[p] = _, v <= l) {
					var S = u - l;
					if ((E > 7e3 || m > 24576) && (S > 423 || !g)) {
						i = Ve(e, y, 0, R, C, N, s, m, w, l - w, i), m = E = s = 0, w = l;
						for (var k = 0; k < 286; ++k) C[k] = 0;
						for (var k = 0; k < 30; ++k) N[k] = 0;
					}
					var I = 2, b = 0, V = z, P = _ - f & 32767;
					if (S > 2 && p == x(l - P)) for (var W = Math.min(d, S) - 1, F = Math.min(32767, l), L = Math.min(258, S); P <= F && --V && _ != f;) {
						if (e[l + I] == e[l + I - P]) {
							for (var B = 0; B < L && e[l + B] == e[l + B - P]; ++B);
							if (B > I) {
								if (I = B, b = P, B > W) break;
								for (var K = Math.min(P, B - 2), Q = 0, k = 0; k < K; ++k) {
									var se = l - P + k & 32767, me = se - A[se] & 32767;
									me > Q && (Q = me, f = se);
								}
							}
						}
						_ = f, f = A[_], P += _ - f & 32767;
					}
					if (b) {
						R[m++] = 268435456 | ze[I] << 18 | We[b];
						var _e = ze[I] & 31, de = We[b] & 31;
						s += we[_e] + Se[de], ++C[257 + _e], ++N[de], v = l + I, ++E;
					} else R[m++] = e[l], ++C[e[l]];
				}
			}
			for (l = Math.max(l, v); l < u; ++l) R[m++] = e[l], ++C[e[l]];
			i = Ve(e, y, g, R, C, N, s, m, w, l - w, i), g || (o.r = i & 7 | y[i / 8 | 0] << 3, i -= 7, o.h = M, o.p = A, o.i = l, o.w = v);
		} else {
			for (var l = o.w || 0; l < u + g; l += 65535) {
				var oe = l + 65535;
				oe >= u && (y[i / 8 | 0] = g, oe = u), i = Je(y, i + 1, e.subarray(l, oe));
			}
			o.i = u;
		}
		return he(h, 0, n + be(i) + a);
	}, _r = (function() {
		for (var e = /* @__PURE__ */ new Int32Array(256), r = 0; r < 256; ++r) {
			for (var t = r, n = 9; --n;) t = (t & 1 && -306674912) ^ t >>> 1;
			e[r] = t;
		}
		return e;
	})(), kr = function() {
		var e = -1;
		return {
			p: function(r) {
				for (var t = e, n = 0; n < r.length; ++n) t = _r[t & 255 ^ r[n]] ^ t >>> 8;
				e = t;
			},
			d: function() {
				return ~e;
			}
		};
	}, Pr = function(e, r, t, n, a) {
		if (!a && (a = { l: 1 }, r.dictionary)) {
			var o = r.dictionary.subarray(-32768), u = new T(o.length + e.length);
			u.set(o), u.set(e, o.length), e = u, a.w = o.length;
		}
		return Ar(e, r.level == null ? 6 : r.level, r.mem == null ? a.l ? Math.ceil(Math.max(8, Math.min(13, Math.log(e.length))) * 1.5) : 20 : 12 + r.mem, t, n, a);
	}, qe = function(e, r) {
		var t = {};
		for (var n in e) t[n] = e[n];
		for (var n in r) t[n] = r[n];
		return t;
	}, ee = function(e, r) {
		return e[r] | e[r + 1] << 8;
	}, Y = function(e, r) {
		return (e[r] | e[r + 1] << 8 | e[r + 2] << 16 | e[r + 3] << 24) >>> 0;
	}, $e = function(e, r) {
		return Y(e, r) + Y(e, r + 4) * 4294967296;
	}, H = function(e, r, t) {
		for (; t; ++r) e[r] = t, t >>>= 8;
	};
	function zr(e, r) {
		return Pr(e, r || {}, 0, 0);
	}
	function Cr(e, r) {
		return wr(e, { i: 2 }, r && r.out, r && r.dictionary);
	}
	var Ge = function(e, r, t, n) {
		for (var a in e) {
			var o = e[a], u = r + a, h = n;
			Array.isArray(o) && (h = qe(n, o[1]), o = o[0]), o instanceof T ? t[u] = [o, h] : (t[u += "/"] = [new T(0), h], Ge(o, u, t, n));
		}
	}, Ye = typeof TextEncoder < "u" && new TextEncoder(), Me = typeof TextDecoder < "u" && new TextDecoder();
	try {
		Me.decode(Ke, { stream: !0 });
	} catch {}
	var Er = function(e) {
		for (var r = "", t = 0;;) {
			var n = e[t++], a = (n > 127) + (n > 223) + (n > 239);
			if (t + a > e.length) return {
				s: r,
				r: he(e, t - 1)
			};
			a ? a == 3 ? (n = ((n & 15) << 18 | (e[t++] & 63) << 12 | (e[t++] & 63) << 6 | e[t++] & 63) - 65536, r += String.fromCharCode(55296 | n >> 10, 56320 | n & 1023)) : a & 1 ? r += String.fromCharCode((n & 31) << 6 | e[t++] & 63) : r += String.fromCharCode((n & 15) << 12 | (e[t++] & 63) << 6 | e[t++] & 63) : r += String.fromCharCode(n);
		}
	};
	function Ae(e, r) {
		if (r) {
			for (var t = new T(e.length), n = 0; n < e.length; ++n) t[n] = e.charCodeAt(n);
			return t;
		}
		if (Ye) return Ye.encode(e);
		for (var a = e.length, o = new T(e.length + (e.length >> 1)), u = 0, h = function(i) {
			o[u++] = i;
		}, n = 0; n < a; ++n) {
			if (u + 5 > o.length) {
				var y = new T(u + 8 + (a - n << 1));
				y.set(o), o = y;
			}
			var g = e.charCodeAt(n);
			g < 128 || r ? h(g) : g < 2048 ? (h(192 | g >> 6), h(128 | g & 63)) : g > 55295 && g < 57344 ? (g = 65536 + (g & 1047552) | e.charCodeAt(++n) & 1023, h(240 | g >> 18), h(128 | g >> 12 & 63), h(128 | g >> 6 & 63), h(128 | g & 63)) : (h(224 | g >> 12), h(128 | g >> 6 & 63), h(128 | g & 63));
		}
		return he(o, 0, u);
	}
	function Xe(e, r) {
		if (r) {
			for (var t = "", n = 0; n < e.length; n += 16384) t += String.fromCharCode.apply(null, e.subarray(n, n + 16384));
			return t;
		} else {
			if (Me) return Me.decode(e);
			var a = Er(e), o = a.s, t = a.r;
			return t.length && J(8), o;
		}
	}
	var br = function(e, r) {
		return r + 30 + ee(e, r + 26) + ee(e, r + 28);
	}, Ir = function(e, r, t) {
		var n = ee(e, r + 28), a = Xe(e.subarray(r + 46, r + 46 + n), !(ee(e, r + 8) & 2048)), o = r + 46 + n, u = Y(e, r + 20), h = t && u == 4294967295 ? Br(e, o) : [
			u,
			Y(e, r + 24),
			Y(e, r + 42)
		], y = h[0], g = h[1], i = h[2];
		return [
			ee(e, r + 10),
			y,
			g,
			a,
			o + ee(e, r + 30) + ee(e, r + 32),
			i
		];
	}, Br = function(e, r) {
		for (; ee(e, r) != 1; r += 4 + ee(e, r + 2));
		return [
			$e(e, r + 12),
			$e(e, r + 4),
			$e(e, r + 20)
		];
	}, xe = function(e) {
		var r = 0;
		if (e) for (var t in e) {
			var n = e[t].length;
			n > 65535 && J(9), r += n + 4;
		}
		return r;
	}, Qe = function(e, r, t, n, a, o, u, h) {
		var y = n.length, g = t.extra, i = h && h.length, c = xe(g);
		H(e, r, u != null ? 33639248 : 67324752), r += 4, u != null && (e[r++] = 20, e[r++] = t.os), e[r] = 20, r += 2, e[r++] = t.flag << 1 | (o < 0 && 8), e[r++] = a && 8, e[r++] = t.compression & 255, e[r++] = t.compression >> 8;
		var d = new Date(t.mtime == null ? Date.now() : t.mtime), z = d.getFullYear() - 1980;
		if ((z < 0 || z > 119) && J(10), H(e, r, z << 25 | d.getMonth() + 1 << 21 | d.getDate() << 16 | d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1), r += 4, o != -1 && (H(e, r, t.crc), H(e, r + 4, o < 0 ? -o - 2 : o), H(e, r + 8, t.size)), H(e, r + 12, y), H(e, r + 14, c), r += 16, u != null && (H(e, r, i), H(e, r + 6, t.attrs), H(e, r + 10, u), r += 14), e.set(n, r), r += y, c) for (var O in g) {
			var A = g[O], M = A.length;
			H(e, r, +O), H(e, r + 2, M), e.set(A, r + 4), r += 4 + M;
		}
		return i && (e.set(h, r), r += i), r;
	}, $r = function(e, r, t, n, a) {
		H(e, r, 101010256), H(e, r + 8, t), H(e, r + 10, t), H(e, r + 12, n), H(e, r + 16, a);
	};
	function Mr(e, r) {
		r || (r = {});
		var t = {}, n = [];
		Ge(e, "", t, r);
		var a = 0, o = 0;
		for (var u in t) {
			var h = t[u], y = h[0], g = h[1], i = g.level == 0 ? 0 : 8, c = Ae(u), d = c.length, z = g.comment, O = z && Ae(z), A = O && O.length, M = xe(g.extra);
			d > 65535 && J(11);
			var j = i ? zr(y, g) : y, D = j.length, x = kr();
			x.p(y), n.push(qe(g, {
				size: y.length,
				crc: x.d(),
				c: j,
				f: c,
				m: O,
				u: d != u.length || O && z.length != A,
				o: a,
				compression: i
			})), a += 30 + d + M + D, o += 76 + 2 * (d + M) + (A || 0) + D;
		}
		for (var R = new T(o + 22), C = a, N = o - a, E = 0; E < n.length; ++E) {
			var c = n[E];
			Qe(R, c.o, c, c.f, c.u, c.c.length);
			var s = 30 + c.f.length + xe(c.extra);
			R.set(c.c, c.o + s), Qe(R, a, c, c.f, c.u, c.c.length, c.o, c.m), a += 16 + s + (c.m ? c.m.length : 0);
		}
		return $r(R, a, n.length, N, C), R;
	}
	function xr(e, r) {
		for (var t = {}, n = e.length - 22; Y(e, n) != 101010256; --n) (!n || e.length - n > 65558) && J(13);
		var a = ee(e, n + 8);
		if (!a) return {};
		var o = Y(e, n + 16), u = o == 4294967295 || a == 65535;
		if (u) {
			var h = Y(e, n - 12);
			u = Y(e, h) == 101075792, u && (a = Y(e, h + 32), o = Y(e, h + 48));
		}
		for (var y = r && r.filter, g = 0; g < a; ++g) {
			var i = Ir(e, o, u), c = i[0], d = i[1], z = i[2], O = i[3], A = i[4], M = i[5], j = br(e, M);
			o = A, (!y || y({
				name: O,
				size: d,
				originalSize: z,
				compression: c
			})) && (c ? c == 8 ? t[O] = Cr(e.subarray(j, j + d), { out: new T(z) }) : J(14, "unknown compression type " + c) : t[O] = he(e, j, j + d));
		}
		return t;
	}
	var Rr = Object.create, Ze = Object.defineProperty, Tr = Object.getOwnPropertyDescriptor, jr = Object.getOwnPropertyNames, Nr = Object.getPrototypeOf, Fr = Object.prototype.hasOwnProperty, Re = (e, r) => () => {
		try {
			return r || e((r = { exports: {} }).exports, r), r.exports;
		} catch (t) {
			throw r = 0, t;
		}
	}, Lr = (e, r, t, n) => {
		if (r && typeof r == "object" || typeof r == "function") for (let a of jr(r)) !Fr.call(e, a) && a !== t && Ze(e, a, {
			get: () => r[a],
			enumerable: !(n = Tr(r, a)) || n.enumerable
		});
		return e;
	}, Ur = (e, r, t) => (t = e != null ? Rr(Nr(e)) : {}, Lr(r || !e || !e.__esModule ? Ze(t, "default", {
		value: e,
		enumerable: !0
	}) : t, e)), Dr = Re(() => {}), Wr = Re(() => {}), Te = Ur(Re((e, r) => {
		(function() {
			"use strict";
			var t = "input is invalid type", n = typeof window == "object", a = n ? window : {};
			a.JS_SHA256_NO_WINDOW && (n = !1);
			var o = !n && typeof self == "object", u = !a.JS_SHA256_NO_NODE_JS && !1;
			u ? a = globalThis : o && (a = self);
			var h = !a.JS_SHA256_NO_COMMON_JS && typeof r == "object" && r.exports, y = typeof define == "function" && define.amd, g = !a.JS_SHA256_NO_ARRAY_BUFFER && typeof ArrayBuffer < "u", i = "0123456789abcdef".split(""), c = [
				-2147483648,
				8388608,
				32768,
				128
			], d = [
				24,
				16,
				8,
				0
			], z = [
				1116352408,
				1899447441,
				3049323471,
				3921009573,
				961987163,
				1508970993,
				2453635748,
				2870763221,
				3624381080,
				310598401,
				607225278,
				1426881987,
				1925078388,
				2162078206,
				2614888103,
				3248222580,
				3835390401,
				4022224774,
				264347078,
				604807628,
				770255983,
				1249150122,
				1555081692,
				1996064986,
				2554220882,
				2821834349,
				2952996808,
				3210313671,
				3336571891,
				3584528711,
				113926993,
				338241895,
				666307205,
				773529912,
				1294757372,
				1396182291,
				1695183700,
				1986661051,
				2177026350,
				2456956037,
				2730485921,
				2820302411,
				3259730800,
				3345764771,
				3516065817,
				3600352804,
				4094571909,
				275423344,
				430227734,
				506948616,
				659060556,
				883997877,
				958139571,
				1322822218,
				1537002063,
				1747873779,
				1955562222,
				2024104815,
				2227730452,
				2361852424,
				2428436474,
				2756734187,
				3204031479,
				3329325298
			], O = [
				"hex",
				"array",
				"digest",
				"arrayBuffer"
			], A = [];
			(a.JS_SHA256_NO_NODE_JS || !Array.isArray) && (Array.isArray = function(s) {
				return Object.prototype.toString.call(s) === "[object Array]";
			}), g && (a.JS_SHA256_NO_ARRAY_BUFFER_IS_VIEW || !ArrayBuffer.isView) && (ArrayBuffer.isView = function(s) {
				return typeof s == "object" && s.buffer && s.buffer.constructor === ArrayBuffer;
			});
			var M = function(s, l) {
				return function(m) {
					return new C(l, !0).update(m)[s]();
				};
			}, j = function(s) {
				var l = M("hex", s);
				u && (l = D(l, s)), l.create = function() {
					return new C(s);
				}, l.update = function(w) {
					return l.create().update(w);
				};
				for (var m = 0; m < O.length; ++m) {
					var v = O[m];
					l[v] = M(v, s);
				}
				return l;
			}, D = function(s, l) {
				var m = Dr(), v = Wr().Buffer, w = l ? "sha224" : "sha256", p;
				v.from && !a.JS_SHA256_NO_BUFFER_FROM ? p = v.from : p = function(f) {
					return new v(f);
				};
				var _ = function(f) {
					if (typeof f == "string") return m.createHash(w).update(f, "utf8").digest("hex");
					if (f == null) throw new Error(t);
					return f.constructor === ArrayBuffer && (f = new Uint8Array(f)), Array.isArray(f) || ArrayBuffer.isView(f) || f.constructor === v ? m.createHash(w).update(p(f)).digest("hex") : s(f);
				};
				return _;
			}, x = function(s, l) {
				return function(m, v) {
					return new N(m, l, !0).update(v)[s]();
				};
			}, R = function(s) {
				var l = x("hex", s);
				l.create = function(w) {
					return new N(w, s);
				}, l.update = function(w, p) {
					return l.create(w).update(p);
				};
				for (var m = 0; m < O.length; ++m) {
					var v = O[m];
					l[v] = x(v, s);
				}
				return l;
			};
			function C(s, l) {
				l ? (A[0] = A[16] = A[1] = A[2] = A[3] = A[4] = A[5] = A[6] = A[7] = A[8] = A[9] = A[10] = A[11] = A[12] = A[13] = A[14] = A[15] = 0, this.blocks = A) : this.blocks = [
					0,
					0,
					0,
					0,
					0,
					0,
					0,
					0,
					0,
					0,
					0,
					0,
					0,
					0,
					0,
					0,
					0
				], s ? (this.h0 = 3238371032, this.h1 = 914150663, this.h2 = 812702999, this.h3 = 4144912697, this.h4 = 4290775857, this.h5 = 1750603025, this.h6 = 1694076839, this.h7 = 3204075428) : (this.h0 = 1779033703, this.h1 = 3144134277, this.h2 = 1013904242, this.h3 = 2773480762, this.h4 = 1359893119, this.h5 = 2600822924, this.h6 = 528734635, this.h7 = 1541459225), this.block = this.start = this.bytes = this.hBytes = 0, this.finalized = this.hashed = !1, this.first = !0, this.is224 = s;
			}
			C.prototype.update = function(s) {
				if (!this.finalized) {
					var l, m = typeof s;
					if (m !== "string") {
						if (m === "object") {
							if (s === null) throw new Error(t);
							if (g && s.constructor === ArrayBuffer) s = new Uint8Array(s);
							else if (!Array.isArray(s) && (!g || !ArrayBuffer.isView(s))) throw new Error(t);
						} else throw new Error(t);
						l = !0;
					}
					for (var v, w = 0, p, _ = s.length, f = this.blocks; w < _;) {
						if (this.hashed && (this.hashed = !1, f[0] = this.block, this.block = f[16] = f[1] = f[2] = f[3] = f[4] = f[5] = f[6] = f[7] = f[8] = f[9] = f[10] = f[11] = f[12] = f[13] = f[14] = f[15] = 0), l) for (p = this.start; w < _ && p < 64; ++w) f[p >>> 2] |= s[w] << d[p++ & 3];
						else for (p = this.start; w < _ && p < 64; ++w) v = s.charCodeAt(w), v < 128 ? f[p >>> 2] |= v << d[p++ & 3] : v < 2048 ? (f[p >>> 2] |= (192 | v >>> 6) << d[p++ & 3], f[p >>> 2] |= (128 | v & 63) << d[p++ & 3]) : v < 55296 || v >= 57344 ? (f[p >>> 2] |= (224 | v >>> 12) << d[p++ & 3], f[p >>> 2] |= (128 | v >>> 6 & 63) << d[p++ & 3], f[p >>> 2] |= (128 | v & 63) << d[p++ & 3]) : (v = 65536 + ((v & 1023) << 10 | s.charCodeAt(++w) & 1023), f[p >>> 2] |= (240 | v >>> 18) << d[p++ & 3], f[p >>> 2] |= (128 | v >>> 12 & 63) << d[p++ & 3], f[p >>> 2] |= (128 | v >>> 6 & 63) << d[p++ & 3], f[p >>> 2] |= (128 | v & 63) << d[p++ & 3]);
						this.lastByteIndex = p, this.bytes += p - this.start, p >= 64 ? (this.block = f[16], this.start = p - 64, this.hash(), this.hashed = !0) : this.start = p;
					}
					return this.bytes > 4294967295 && (this.hBytes += this.bytes / 4294967296 << 0, this.bytes = this.bytes % 4294967296), this;
				}
			}, C.prototype.finalize = function() {
				if (!this.finalized) {
					this.finalized = !0;
					var s = this.blocks, l = this.lastByteIndex;
					s[16] = this.block, s[l >>> 2] |= c[l & 3], this.block = s[16], l >= 56 && (this.hashed || this.hash(), s[0] = this.block, s[16] = s[1] = s[2] = s[3] = s[4] = s[5] = s[6] = s[7] = s[8] = s[9] = s[10] = s[11] = s[12] = s[13] = s[14] = s[15] = 0), s[14] = this.hBytes << 3 | this.bytes >>> 29, s[15] = this.bytes << 3, this.hash();
				}
			}, C.prototype.hash = function() {
				var s = this.h0, l = this.h1, m = this.h2, v = this.h3, w = this.h4, p = this.h5, _ = this.h6, f = this.h7, S = this.blocks, k, I, b, V, P, W, F, L, B, K, Q;
				for (k = 16; k < 64; ++k) P = S[k - 15], I = (P >>> 7 | P << 25) ^ (P >>> 18 | P << 14) ^ P >>> 3, P = S[k - 2], b = (P >>> 17 | P << 15) ^ (P >>> 19 | P << 13) ^ P >>> 10, S[k] = S[k - 16] + I + S[k - 7] + b << 0;
				for (Q = l & m, k = 0; k < 64; k += 4) this.first ? (this.is224 ? (L = 300032, P = S[0] - 1413257819, f = P - 150054599 << 0, v = P + 24177077 << 0) : (L = 704751109, P = S[0] - 210244248, f = P - 1521486534 << 0, v = P + 143694565 << 0), this.first = !1) : (I = (s >>> 2 | s << 30) ^ (s >>> 13 | s << 19) ^ (s >>> 22 | s << 10), b = (w >>> 6 | w << 26) ^ (w >>> 11 | w << 21) ^ (w >>> 25 | w << 7), L = s & l, V = L ^ s & m ^ Q, F = w & p ^ ~w & _, P = f + b + F + z[k] + S[k], W = I + V, f = v + P << 0, v = P + W << 0), I = (v >>> 2 | v << 30) ^ (v >>> 13 | v << 19) ^ (v >>> 22 | v << 10), b = (f >>> 6 | f << 26) ^ (f >>> 11 | f << 21) ^ (f >>> 25 | f << 7), B = v & s, V = B ^ v & l ^ L, F = f & w ^ ~f & p, P = _ + b + F + z[k + 1] + S[k + 1], W = I + V, _ = m + P << 0, m = P + W << 0, I = (m >>> 2 | m << 30) ^ (m >>> 13 | m << 19) ^ (m >>> 22 | m << 10), b = (_ >>> 6 | _ << 26) ^ (_ >>> 11 | _ << 21) ^ (_ >>> 25 | _ << 7), K = m & v, V = K ^ m & s ^ B, F = _ & f ^ ~_ & w, P = p + b + F + z[k + 2] + S[k + 2], W = I + V, p = l + P << 0, l = P + W << 0, I = (l >>> 2 | l << 30) ^ (l >>> 13 | l << 19) ^ (l >>> 22 | l << 10), b = (p >>> 6 | p << 26) ^ (p >>> 11 | p << 21) ^ (p >>> 25 | p << 7), Q = l & m, V = Q ^ l & v ^ K, F = p & _ ^ ~p & f, P = w + b + F + z[k + 3] + S[k + 3], W = I + V, w = s + P << 0, s = P + W << 0, this.chromeBugWorkAround = !0;
				this.h0 = this.h0 + s << 0, this.h1 = this.h1 + l << 0, this.h2 = this.h2 + m << 0, this.h3 = this.h3 + v << 0, this.h4 = this.h4 + w << 0, this.h5 = this.h5 + p << 0, this.h6 = this.h6 + _ << 0, this.h7 = this.h7 + f << 0;
			}, C.prototype.hex = function() {
				this.finalize();
				var s = this.h0, l = this.h1, m = this.h2, v = this.h3, w = this.h4, p = this.h5, _ = this.h6, f = this.h7, S = i[s >>> 28 & 15] + i[s >>> 24 & 15] + i[s >>> 20 & 15] + i[s >>> 16 & 15] + i[s >>> 12 & 15] + i[s >>> 8 & 15] + i[s >>> 4 & 15] + i[s & 15] + i[l >>> 28 & 15] + i[l >>> 24 & 15] + i[l >>> 20 & 15] + i[l >>> 16 & 15] + i[l >>> 12 & 15] + i[l >>> 8 & 15] + i[l >>> 4 & 15] + i[l & 15] + i[m >>> 28 & 15] + i[m >>> 24 & 15] + i[m >>> 20 & 15] + i[m >>> 16 & 15] + i[m >>> 12 & 15] + i[m >>> 8 & 15] + i[m >>> 4 & 15] + i[m & 15] + i[v >>> 28 & 15] + i[v >>> 24 & 15] + i[v >>> 20 & 15] + i[v >>> 16 & 15] + i[v >>> 12 & 15] + i[v >>> 8 & 15] + i[v >>> 4 & 15] + i[v & 15] + i[w >>> 28 & 15] + i[w >>> 24 & 15] + i[w >>> 20 & 15] + i[w >>> 16 & 15] + i[w >>> 12 & 15] + i[w >>> 8 & 15] + i[w >>> 4 & 15] + i[w & 15] + i[p >>> 28 & 15] + i[p >>> 24 & 15] + i[p >>> 20 & 15] + i[p >>> 16 & 15] + i[p >>> 12 & 15] + i[p >>> 8 & 15] + i[p >>> 4 & 15] + i[p & 15] + i[_ >>> 28 & 15] + i[_ >>> 24 & 15] + i[_ >>> 20 & 15] + i[_ >>> 16 & 15] + i[_ >>> 12 & 15] + i[_ >>> 8 & 15] + i[_ >>> 4 & 15] + i[_ & 15];
				return this.is224 || (S += i[f >>> 28 & 15] + i[f >>> 24 & 15] + i[f >>> 20 & 15] + i[f >>> 16 & 15] + i[f >>> 12 & 15] + i[f >>> 8 & 15] + i[f >>> 4 & 15] + i[f & 15]), S;
			}, C.prototype.toString = C.prototype.hex, C.prototype.digest = function() {
				this.finalize();
				var s = this.h0, l = this.h1, m = this.h2, v = this.h3, w = this.h4, p = this.h5, _ = this.h6, f = this.h7, S = [
					s >>> 24 & 255,
					s >>> 16 & 255,
					s >>> 8 & 255,
					s & 255,
					l >>> 24 & 255,
					l >>> 16 & 255,
					l >>> 8 & 255,
					l & 255,
					m >>> 24 & 255,
					m >>> 16 & 255,
					m >>> 8 & 255,
					m & 255,
					v >>> 24 & 255,
					v >>> 16 & 255,
					v >>> 8 & 255,
					v & 255,
					w >>> 24 & 255,
					w >>> 16 & 255,
					w >>> 8 & 255,
					w & 255,
					p >>> 24 & 255,
					p >>> 16 & 255,
					p >>> 8 & 255,
					p & 255,
					_ >>> 24 & 255,
					_ >>> 16 & 255,
					_ >>> 8 & 255,
					_ & 255
				];
				return this.is224 || S.push(f >>> 24 & 255, f >>> 16 & 255, f >>> 8 & 255, f & 255), S;
			}, C.prototype.array = C.prototype.digest, C.prototype.arrayBuffer = function() {
				this.finalize();
				var s = /* @__PURE__ */ new ArrayBuffer(this.is224 ? 28 : 32), l = new DataView(s);
				return l.setUint32(0, this.h0), l.setUint32(4, this.h1), l.setUint32(8, this.h2), l.setUint32(12, this.h3), l.setUint32(16, this.h4), l.setUint32(20, this.h5), l.setUint32(24, this.h6), this.is224 || l.setUint32(28, this.h7), s;
			};
			function N(s, l, m) {
				var v, w = typeof s;
				if (w === "string") {
					var p = [], _ = s.length, f = 0, S;
					for (v = 0; v < _; ++v) S = s.charCodeAt(v), S < 128 ? p[f++] = S : S < 2048 ? (p[f++] = 192 | S >>> 6, p[f++] = 128 | S & 63) : S < 55296 || S >= 57344 ? (p[f++] = 224 | S >>> 12, p[f++] = 128 | S >>> 6 & 63, p[f++] = 128 | S & 63) : (S = 65536 + ((S & 1023) << 10 | s.charCodeAt(++v) & 1023), p[f++] = 240 | S >>> 18, p[f++] = 128 | S >>> 12 & 63, p[f++] = 128 | S >>> 6 & 63, p[f++] = 128 | S & 63);
					s = p;
				} else if (w === "object") {
					if (s === null) throw new Error(t);
					if (g && s.constructor === ArrayBuffer) s = new Uint8Array(s);
					else if (!Array.isArray(s) && (!g || !ArrayBuffer.isView(s))) throw new Error(t);
				} else throw new Error(t);
				s.length > 64 && (s = new C(l, !0).update(s).array());
				var k = [], I = [];
				for (v = 0; v < 64; ++v) {
					var b = s[v] || 0;
					k[v] = 92 ^ b, I[v] = 54 ^ b;
				}
				C.call(this, l, m), this.update(I), this.oKeyPad = k, this.inner = !0, this.sharedMemory = m;
			}
			N.prototype = new C(), N.prototype.finalize = function() {
				if (C.prototype.finalize.call(this), this.inner) {
					this.inner = !1;
					var s = this.array();
					C.call(this, this.is224, this.sharedMemory), this.update(this.oKeyPad), this.update(s), C.prototype.finalize.call(this);
				}
			};
			var E = j();
			E.sha256 = E, E.sha224 = j(!0), E.sha256.hmac = R(), E.sha224.hmac = R(!0), h ? r.exports = E : (a.sha256 = E.sha256, a.sha224 = E.sha224, y && define(function() {
				return E;
			}));
		})();
	})(), 1).sha256;
	function er(e = "") {
		const r = String(e || ""), t = r.lastIndexOf("."), n = Math.max(r.lastIndexOf("/"), r.lastIndexOf("\\"));
		return t === -1 || t < n ? "" : r.slice(t).toLowerCase();
	}
	const ve = "local/", Hr = "session-local-source", Jr = /* @__PURE__ */ new Map([
		[".png", "image/png"],
		[".jpg", "image/jpeg"],
		[".jpeg", "image/jpeg"],
		[".webp", "image/webp"],
		[".gif", "image/gif"]
	]);
	function rr(e = "") {
		return Jr.get(er(e)) || "";
	}
	function Vr(e = "") {
		const r = ae(e);
		return !r.startsWith("local/") || r.includes("..") || !rr(r) || r.split("/").some((t) => !t || t === "." || /[\p{Cc}]/u.test(t)) ? "" : r;
	}
	function Kr(e, r = "source") {
		return String(e || "").trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").replace(/\s+/g, " ").split("/").filter(Boolean).join("-").trim() || r;
	}
	function ae(e = "") {
		return String(e || "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
	}
	function qr(e = "") {
		return ae(e).split("/").filter(Boolean)[1] || "";
	}
	function Gr(e = "") {
		const r = ae(e).replace(/\/+$/, "");
		if (!r.startsWith("local/") || r.includes("..")) return "";
		const t = r.split("/").filter(Boolean);
		return t.length < 2 ? "" : t.length === 2 ? ve : `${ve}${t[1]}/`;
	}
	function Yr(e = "") {
		const r = ae(e), t = Gr(r);
		return !t || !r.startsWith(t) ? "" : r.slice(t.length);
	}
	function tr(e = "", r = "source") {
		const t = ae(e).replace(/\/+$/, "");
		return t === "local" ? ve : t.startsWith("local/") && !t.includes("..") && t.split("/").filter(Boolean).length >= 2 ? `${t}/` : `${ve}${Kr(r, "source")}/`;
	}
	function Xr(e = "") {
		const r = ae(e).replace(/^\/+|\/+$/g, "");
		return !r || r.includes("..") ? "" : r;
	}
	function Qr(e = []) {
		const r = /* @__PURE__ */ new Set();
		return e.forEach((t) => {
			const n = String(t?.relativePath || "").split("/").filter(Boolean).slice(0, -1);
			n.forEach((a, o) => {
				r.add(n.slice(0, o + 1).join("/"));
			});
		}), Array.from(r).sort((t, n) => t.localeCompare(n, "zh-CN"));
	}
	function Zr(e = {}, r = "") {
		return Object.prototype.hasOwnProperty.call(e, "originalContent") ? e.originalContent === null ? null : typeof e.originalContent == "string" ? e.originalContent : r : r;
	}
	function je(e = {}) {
		if (!e || typeof e != "object") return null;
		const r = ae(e.path || e.publicPath || "");
		if (!r.startsWith("local/") || r.includes("..")) return null;
		const t = String(e.name || "").trim() || r.split("/").pop() || "file", n = {
			path: r,
			publicPath: r,
			relativePath: ae(e.relativePath || Yr(r) || t) || t,
			name: t,
			source: Hr,
			extension: er(r),
			rootPath: tr(e.rootPath, qr(r) || "source")
		};
		if (e.kind === "image") return !Vr(r) || e.mimeType !== rr(r) || !Number.isSafeInteger(e.sizeBytes) || e.sizeBytes < 1 || typeof e.blobId != "string" || !e.blobId ? null : {
			...n,
			kind: "image",
			mimeType: e.mimeType,
			sizeBytes: e.sizeBytes,
			blobId: e.blobId
		};
		const a = typeof e.content == "string" ? e.content : "";
		return {
			...n,
			sizeBytes: Math.max(0, Number(e.sizeBytes) || new TextEncoder().encode(a).length),
			content: a,
			originalContent: Zr(e, a),
			...typeof e.originalGroupHash == "string" ? { originalGroupHash: e.originalGroupHash } : {},
			...typeof e.originalRelativePath == "string" ? { originalRelativePath: e.originalRelativePath } : {}
		};
	}
	function et({ sourceId: e, label: r, rootPath: t, importedAt: n, files: a, directories: o } = {}) {
		const u = String(r || "").trim() || "source", h = Array.isArray(a) ? a.map(je).filter((y) => y !== null) : [];
		return {
			sourceId: String(e || "").trim(),
			label: u,
			rootPath: tr(t, u),
			importedAt: Number.isFinite(Number(n)) ? Number(n) : Date.now(),
			files: h,
			directories: Array.from(/* @__PURE__ */ new Set([...Array.isArray(o) ? o.map(Xr).filter(Boolean) : [], ...Qr(h)])).sort((y, g) => y.localeCompare(g, "zh-CN"))
		};
	}
	function rt(e = []) {
		return Array.isArray(e) ? e.map((r) => {
			if (!r || typeof r != "object") return null;
			const t = String(r.sourceId || "").trim();
			if (!t) return null;
			const n = Array.isArray(r.files) ? r.files.map(je).filter((a) => a !== null) : [];
			return et({
				sourceId: t,
				label: r.label,
				rootPath: r.rootPath,
				importedAt: r.importedAt,
				files: n,
				directories: r.directories
			});
		}).filter((r) => r !== null).filter((r) => r.files.length || r.directories.length || r.rootPath) : [];
	}
	function tt(e = []) {
		const r = rt(e), t = /* @__PURE__ */ new Set(), n = /* @__PURE__ */ new Set([ve]), a = /* @__PURE__ */ new Set(), o = /* @__PURE__ */ new Set(), u = [];
		return r.forEach((h) => {
			const y = String(h?.sourceId || "").trim(), g = String(h?.rootPath || "").trim();
			y ? a.has(y) ? u.push(`duplicate_source_id:${y}`) : a.add(y) : u.push("missing_source_id"), g ? o.has(g) ? u.push(`duplicate_root_path:${g}`) : (o.add(g), n.add(g)) : u.push("missing_root_path"), (Array.isArray(h?.directories) ? h.directories : []).forEach((i) => {
				const c = `${g}${String(i || "").replace(/\/+$/, "")}/`;
				n.add(c);
			}), (Array.isArray(h?.files) ? h.files : []).forEach((i) => {
				const c = String(i?.publicPath || i?.path || "").trim();
				if (!c) {
					u.push("missing_file_path");
					return;
				}
				if (t.has(c)) {
					u.push(`duplicate_file_path:${c}`);
					return;
				}
				t.add(c), c.startsWith(g) || u.push(`file_outside_root:${c}`);
				const d = String(i?.relativePath || "").trim();
				d && c.slice(g.length) !== d && u.push(`relative_path_mismatch:${c}`);
			});
		}), t.forEach((h) => {
			const y = h.split("/");
			let g = "";
			for (let i = 0; i < y.length - 1; i += 1) g = g ? `${g}${y[i]}/` : `${y[i]}/`, t.has(g.replace(/\/+$/, "")) && u.push(`file_directory_conflict:${g}`);
		}), n.forEach((h) => {
			const y = String(h || "").replace(/\/+$/, "");
			y && t.has(y) && u.push(`file_directory_conflict:${y}`);
		}), {
			ok: u.length === 0,
			errors: u
		};
	}
	function nt(e = []) {
		return tt(e);
	}
	const at = "design.md", it = "work.md";
	Object.freeze({
		title: "编辑角色卡",
		open: "打开角色卡文件",
		save: "写回角色卡",
		saved: "已写回角色卡",
		assets: "角色卡图片",
		openCurrent: "编辑当前角色卡",
		openHint: "按名称编辑条目、正则和循环任务",
		checkRules: "查看规则",
		testRules: "让助手测试",
		testRequest: "请帮我测试当前文件涉及的变量玩法。有错误就修复并重新测试，告诉我结果。",
		variableFiles: {
			variables: "变量规则",
			"definition.json": "规则定义",
			functions: "计算函数",
			tools: "模型工具",
			scripts: "阶段脚本"
		},
		savedLater: "已写回点击时的内容，之后的编辑仍在工作区",
		noCard: "请先打开一张角色卡",
		changedCard: "当前角色卡已切换，请回到对应角色卡后写回",
		setAvatar: "更换角色卡封面",
		avatarSaved: (e) => `已更换「${e}」的封面`,
		avatarTarget: "请指定要更换封面的角色卡。",
		avatarUnsafeFileName: "这张角色卡的文件名无法安全更换封面。请在角色卡管理里重命名，名称里不要带「.png」，再试一次。",
		avatarImageMissing: "找不到这张工作区图片，请选一张仍在工作区里的图片。",
		avatarImageInvalid: "这张图片打不开，原封面未改动。请选另一张图片。",
		avatarSaveFailed: (e) => `酒馆没有接受这次换图（HTTP ${e}）。`,
		avatarUnconfirmed: "未能确认封面已换好，请先查看角色头像再决定是否重试。",
		avatarRefreshFailed: "请刷新页面查看新头像。",
		conflict: "酒馆里的版本和这份草稿记录的原版不同。这项未写回，草稿已保留。",
		missingOriginal: "酒馆里已有这一项，但工作区草稿没有可供比对的原版。这项未写回，草稿已保留。",
		overwriteSelection: "指定覆盖的文件必须包含在本次写回的文件中。",
		overwriteVariableFile: "变量规则按整包保存，不能按单个文件覆盖。草稿已保留。",
		savePrivate: "保存到我的账号",
		savedPrivate: "已保存到我的账号，不随角色卡导出",
		savedPrivateLater: "已保存到我的账号，之后的编辑仍在工作区",
		designTitle: "角色卡制作资料",
		designReadFailed: "读取制作资料失败，请检查酒馆连接后重试。",
		designWriteFailed: "保存制作资料失败，请检查酒馆连接后重试。",
		designDeleteFailed: "删除制作资料失败，请检查酒馆连接后重试。",
		invalidWork: "验收目录损坏，原文件已保留。请从备份恢复验收目录后重试。",
		checkOriginalMissing: "找不到已保存的验收场景，工作区草稿已保留。",
		checksPending: (e, r) => r ? `「${e}」的验收场景尚未移至「${r}」。其他资料可以继续使用。` : `「${e}」的验收场景尚未清理。`,
		notesUnavailable: (e) => `未能读取${e}，本地内容已保留。请重新打开角色卡文件后再核对。`,
		rulesDraftConflict: "角色卡的变量规则已更新，工作区保留了整套本地草稿。请先核对版本，草稿的验收结果仅适用于这份草稿。",
		checkMoveConflict: "验收场景的原文件已更改，或新名称已被占用。草稿已保留，请先核对两份内容。",
		designMoveConflict: "新名称下已有另一份制作资料。请先在工作区保留两份内容、处理重名，再重试。",
		designDraftConflict: "酒馆里的制作资料有更新，工作区草稿已保留。请先另存草稿，再重新读取并合并。",
		designWorkspaceChanged: "读取期间工作区内容发生了变化，已保留你的编辑。请重新打开角色卡文件。",
		lifecyclePending: (e, r) => r ? `角色卡已改名，工作区与制作资料从「${e}」迁移到「${r}」尚未完成。` : `角色卡「${e}」已删除，工作区与制作资料清理尚未完成。`,
		lifecycleRetry: "点击此通知重试；重新打开对应角色卡文件也会重试。刷新后仍会继续处理。",
		lifecycleRestoreFailed: "未能恢复角色卡待完成的改名和删除。其他功能可继续使用，请点击此通知重试。",
		lifecycleRecordRetry: "恢复记录尚未保存。请保持页面打开，点击此通知重试。",
		missing: "工作区中没有这个文件",
		unsupported: "这个文件没有对应的角色卡写回位置",
		invalidObject: "设置需要是 JSON 对象",
		identity: "已有条目的 id 需要保留；新建条目请使用独立文件和新的 id。",
		invalidDocument: "条目文件需要以两行 --- 包住 JSON 设置（id、name、settings），后面是正文或脚本。",
		invalidIdentity: "世界书条目的 id 需要是非负整数；正则和循环任务的 id 需要是非空字符串。",
		documentSettings: "名称填写在 name，正文或脚本放在设置块后面；settings 只填写其他设置。",
		duplicateIdentity: "有多个工作区文件指向同一个条目，请先合并编辑内容。",
		unnamed: "未命名",
		body: "正文",
		settings: "设置",
		script: "执行脚本",
		replacement: "替换内容",
		source: "完整文件",
		assetInvalid: "角色卡图片的资料或原文件不一致，请重新选图。",
		damagedAsset: (e, r) => `第 ${e} 张图片${r ? `（${r}）` : ""}的资料损坏。原记录保留在角色卡中，可替换或移除。`,
		assetMissing: "找不到这个图片键的原图。",
		assetDraftNote: "草稿已更新，写回角色卡后生效",
		assetDraftUnchanged: "草稿内容未变；角色卡以写回结果为准",
		assetActions: {
			list: "查看角色卡图片",
			read: "预览角色卡图片",
			set: "设置角色卡图片草稿",
			remove: "移除角色卡图片草稿"
		},
		assetListIncomplete: "部分任务文件无法读取，请修复列出的文件后重新查看图片。",
		assetListSummary: (e, r) => `已读取 ${e} 个图片任务${r ? `，${r} 个任务文件无法读取` : ""}`,
		assetImageLabel: (e, r) => `${e} · ${r}`,
		assetDraftImageMissing: (e, r) => `图片键「${e}」的草稿原图缺失（${r}）。请重新选择图片并设置到这个键，再写回角色卡。`,
		assetOpenRequired: "请先打开当前角色卡的工作区。",
		assetTaskPath: "请指定当前角色卡 tasks/ 下的图片任务文件。",
		assetTaskRequired: "这个文件不是专用图片任务，请为图片指定新的任务文件。",
		assetKey: "图片键需以英文字母或数字开头，最多 80 字符；可用英文字母、数字、点、下划线和连字符。",
		folders: {
			cards: "角色卡",
			assets: "角色卡图片",
			world_book: "世界书",
			regex: "正则",
			tasks: "循环任务",
			message: "开场白",
			checks: "验收场景"
		},
		fields: {
			[at]: "设计方案",
			[it]: "制作记录",
			"card.json": "角色资料",
			"description.md": "角色描述",
			"personality.md": "性格",
			"scenario.md": "场景",
			"mes_example.md": "对话示例",
			"system_prompt.md": "系统提示",
			"post_history_instructions.md": "历史后提示",
			"creator_notes.md": "作者备注"
		},
		greeting: (e) => e === 0 ? "首条开场白" : `备选开场白 ${e}`,
		greetingGap: "新开场白请接在现有序号之后",
		unconfirmed: "未能确认写回结果，请重新读取酒馆中的内容",
		noFiles: "请指定要写回的文件",
		unsupportedSetting: "card.json 只编辑名称、标签、作者、版本和主世界书，正文与条目请编辑对应文件",
		help: "文件在工作区编辑，写回后才修改角色卡。",
		failed: "部分文件未写回",
		unchanged: "内容没有变化"
	});
	function st(e) {
		return new Map(e.flatMap((r) => r.files.filter((t) => t.kind === "image").map((t) => [t.blobId, t])));
	}
	const ge = {
		title: "酒馆存档",
		upload: "将本地保存到酒馆",
		restore: "从酒馆同步到本地",
		uploadConfirm: "将这台设备的小白助手聊天记录和工作区保存到酒馆。如果已有存档，会替换那一份。这台设备的内容保留。",
		restoreConfirm: "用酒馆存档替换这台设备的小白助手聊天记录和工作区。这台设备独有的内容会被覆盖，酒馆存档保留。",
		save: "保存到酒馆",
		replace: "替换本地内容",
		cancel: "取消",
		close: "关闭",
		stopWaiting: "停止等待",
		saving: "正在保存到酒馆…",
		restoring: "正在下载存档…",
		unpacking: "正在解压并检查存档…",
		applying: "正在恢复聊天记录和工作区…",
		downloadProgress(e, r, t) {
			const [n, a] = r >= 1e6 ? ["MB", 1e6] : r >= 1e3 ? ["kB", 1e3] : ["B", 1], o = (u) => Number((u / a).toFixed(1));
			return `${o(e)} / ${o(r)} ${n} · ${t}%`;
		},
		uploaded: "已保存到酒馆",
		restored: "已从酒馆恢复",
		busy: "请等当前操作结束后再使用酒馆存档。",
		edit: "请先完成正在编辑的消息。",
		unsaved: "有工作区改动尚未保存，请先处理后再试。",
		invalid: "存档不完整或已损坏。",
		version: "此存档版本不受当前助手支持。",
		tooLarge: "此存档超过 256 MiB，无法在设备上安全处理。",
		unreadable: "设备未能读取存档数据。",
		missing: "这个酒馆账号还没有小白助手存档。",
		unknown: "上传中断，未能确认酒馆是否收到存档。请检查连接后再试。",
		http: (e) => `酒馆文件请求失败（${e}）。`
	}, nr = Object.freeze({
		pending: "待办",
		in_progress: "进行中",
		completed: "已完成"
	}), ar = 12, ir = 160;
	function sr(e) {
		return Array.isArray(e) && e.length <= ar && e.every((r) => r && typeof r == "object" && Object.keys(r).length === 2 && typeof r.content == "string" && r.content.trim().length > 0 && r.content.length <= ir && !/[\r\n]/u.test(r.content) && typeof r.status == "string" && Object.hasOwn(nr, r.status));
	}
	[
		"Save the current task checklist. Each successful write replaces the previous checklist.",
		"Update promptly when a stage finishes or the approach changes.",
		"When moving to the next step, mark the finished step complete and the next step in progress in one write.",
		"Before giving the final reply, update the checklist if it differs from the actual progress. Leave unfinished steps unchecked and explain in the reply what remains and why.",
		"Returns {ok:true} after saving. Validation or save failures return ok:false, error and message, and leave the previous checklist unchanged."
	].join(`
`), Object.keys(nr);
	const or = "littlewhitebox-assistant-backup", lr = 1, pe = "assistant.json", ie = "manifest.json", fr = (e) => `images/${e}`, X = (e) => e !== null && typeof e == "object" && !Array.isArray(e), Ne = (e) => Array.isArray(e) && e.every((r) => typeof r == "string");
	function U(e) {
		if (!e) throw new Error(ge.invalid);
	}
	var hr = class extends Error {};
	function ye(e) {
		if (e > 268435456) throw new hr(ge.tooLarge);
	}
	function cr(e) {
		try {
			return JSON.parse(Xe(e));
		} catch {
			throw new Error(ge.invalid);
		}
	}
	function ur(e) {
		U(X(e) && Array.isArray(e.messages) && Array.isArray(e.plans) && Array.isArray(e.compactions) && e.compactions.every(X) && Ne(e.archivedSkillIds) && Array.isArray(e.localSources) && Ne(e.deletedCardFiles));
		for (const n of e.messages) U(X(n) && [
			"user",
			"assistant",
			"tool",
			"notice"
		].includes(n.role) && typeof n.content == "string" && !n.streaming && !n.approvalRequest && !("sessionId" in n) && !("order" in n) && (n.compactionEpoch === void 0 || Number.isSafeInteger(n.compactionEpoch) && n.compactionEpoch >= 0 && n.compactionEpoch <= e.compactions.length) && (n.toolCalls === void 0 || Array.isArray(n.toolCalls) && n.toolCalls.every((a) => X(a) && typeof a.id == "string" && typeof a.name == "string" && typeof a.arguments == "string")) && (n.thoughts === void 0 || Array.isArray(n.thoughts) && n.thoughts.every((a) => X(a) && typeof a.text == "string")) && (n.attachments === void 0 || Array.isArray(n.attachments) && n.attachments.every((a) => X(a) && a.kind === "image" && typeof a.name == "string")));
		for (const n of e.compactions) {
			if (n.plan !== void 0) {
				const a = n.plan;
				U(X(a) && sr(a.steps) && a.steps.length > 0 && (a.throughUser === void 0 || a.throughUser === !0) && (a.inHistory === void 0 || a.inHistory === !0));
			}
			n.turnStart?.planSteps !== void 0 && U(sr(n.turnStart.planSteps));
		}
		const r = /* @__PURE__ */ new Set();
		for (const n of e.plans) U(X(n) && typeof n.id == "string" && n.id && !r.has(n.id) && !("sessionId" in n) && typeof n.title == "string" && typeof n.status == "string"), r.add(n.id);
		const t = /* @__PURE__ */ new Map();
		for (const n of e.localSources) {
			U(X(n) && typeof n.sourceId == "string" && n.sourceId && typeof n.rootPath == "string" && Array.isArray(n.files) && Ne(n.directories));
			for (const a of n.files) {
				const o = X(a) && je(a);
				if (U(o && o.path === a.path && (a.kind === "image" || typeof a.content == "string")), a.kind !== "image") continue;
				const u = t.get(a.blobId);
				U(!u || u.mimeType === a.mimeType && u.sizeBytes === a.sizeBytes), t.set(a.blobId, a);
			}
		}
		return U(nt(e.localSources).ok && e.deletedCardFiles.every((n) => n.startsWith("local/cards/") && !n.includes(".."))), [...st(e.localSources).values()];
	}
	async function lt({ data: e, blobs: r }) {
		const t = ur(e);
		U(t.length === r.length);
		const n = Ae(JSON.stringify(e)), a = { [pe]: n }, o = { [pe]: Te(n) };
		let u = n.length;
		for (const [y, g] of r.entries()) U(g instanceof Blob && g.size === t[y].sizeBytes && g.type === t[y].mimeType), u += g.size;
		ye(u);
		for (const [y, g] of r.entries()) {
			const i = new Uint8Array(await g.arrayBuffer()), c = fr(y);
			o[c] = Te(i), a[c] = [i, { level: 0 }];
		}
		a[ie] = Ae(JSON.stringify({
			format: or,
			version: lr,
			hashes: o
		})), ye(u + a[ie].length);
		const h = Mr(a, { level: 1 });
		return ye(h.length), h;
	}
	function ft(e) {
		ye(e.byteLength);
		let r, t = 0;
		const n = /* @__PURE__ */ new Set();
		try {
			r = xr(e, { filter(h) {
				return U(!n.has(h.name) && (h.name === ie || h.name === pe || /^images\/\d+$/.test(h.name))), n.add(h.name), t += h.originalSize, ye(t), !0;
			} });
		} catch (h) {
			throw h instanceof hr ? h : new Error(ge.invalid, { cause: h });
		}
		U(r[ie] && r[pe]);
		const a = cr(r[ie]);
		if (U(a?.format === or), a.version !== lr) throw new Error(ge.version);
		U(X(a.hashes) && n.size === Object.keys(a.hashes).length + 1);
		for (const h of n) h !== ie && U(Te(r[h]) === a.hashes[h]);
		const o = cr(r[pe]), u = ur(o);
		return U(n.size === u.length + 2), {
			data: o,
			blobs: u.map((h, y) => {
				const g = r[fr(y)];
				return U(g && g.byteLength === h.sizeBytes), new Blob([g], { type: h.mimeType });
			})
		};
	}
	self.onmessage = async ({ data: { operation: e, value: r } }) => {
		try {
			if (e === "encode") {
				const t = await lt(r);
				self.postMessage({ value: t }, [t.buffer]);
			} else self.postMessage({ value: ft(r) });
		} catch (t) {
			self.postMessage({ error: String(t?.message || t) });
		}
	};
})();
