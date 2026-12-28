(function() {
	var x = Uint8Array, q = Uint16Array, Pe = Int32Array, Se = new x([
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
	]), Ae = new x([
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
	]), Oe = new x([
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
	]), He = function(e, r) {
		for (var t = new q(31), n = 0; n < 31; ++n) t[n] = r += 1 << e[n - 1];
		for (var i = new Pe(t[30]), n = 1; n < 30; ++n) for (var o = t[n]; o < t[n + 1]; ++o) i[o] = o - t[n] << 5 | n;
		return {
			b: t,
			r: i
		};
	}, Je = He(Se, 2), Ke = Je.b, ze = Je.r;
	Ke[28] = 258, ze[258] = 28;
	for (var Ve = He(Ae, 0), wr = Ve.b, qe = Ve.r, Ie = new q(32768), $ = 0; $ < 32768; ++$) {
		var te = ($ & 43690) >> 1 | ($ & 21845) << 1;
		te = (te & 52428) >> 2 | (te & 13107) << 2, te = (te & 61680) >> 4 | (te & 3855) << 4, Ie[$] = ((te & 65280) >> 8 | (te & 255) << 8) >> 1;
	}
	for (var Z = (function(e, r, t) {
		for (var n = e.length, i = 0, o = new q(r); i < n; ++i) e[i] && ++o[e[i] - 1];
		var u = new q(r);
		for (i = 1; i < r; ++i) u[i] = u[i - 1] + o[i - 1] << 1;
		var f;
		if (t) {
			f = new q(1 << r);
			var y = 15 - r;
			for (i = 0; i < n; ++i) if (e[i]) for (var g = i << 4 | e[i], a = r - e[i], h = u[e[i] - 1]++ << a, d = h | (1 << a) - 1; h <= d; ++h) f[Ie[h] >> y] = g;
		} else for (f = new q(n), i = 0; i < n; ++i) e[i] && (f[i] = Ie[u[e[i] - 1]++] >> 15 - e[i]);
		return f;
	}), ne = new x(288), $ = 0; $ < 144; ++$) ne[$] = 8;
	for (var $ = 144; $ < 256; ++$) ne[$] = 9;
	for (var $ = 256; $ < 280; ++$) ne[$] = 7;
	for (var $ = 280; $ < 288; ++$) ne[$] = 8;
	for (var fe = new x(32), $ = 0; $ < 32; ++$) fe[$] = 5;
	var Sr = Z(ne, 9, 0), Ar = Z(ne, 9, 1), kr = Z(fe, 5, 0), br = Z(fe, 5, 1), Be = function(e) {
		for (var r = e[0], t = 1; t < e.length; ++t) e[t] > r && (r = e[t]);
		return r;
	}, Y = function(e, r, t) {
		var n = r / 8 | 0;
		return (e[n] | e[n + 1] << 8) >> (r & 7) & t;
	}, Ce = function(e, r) {
		var t = r / 8 | 0;
		return (e[t] | e[t + 1] << 8 | e[t + 2] << 16) >> (r & 7);
	}, Ee = function(e) {
		return (e + 7) / 8 | 0;
	}, he = function(e, r, t) {
		return (r == null || r < 0) && (r = 0), (t == null || t > e.length) && (t = e.length), new x(e.subarray(r, t));
	}, _r = [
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
		var n = new Error(r || _r[e]);
		if (n.code = e, Error.captureStackTrace && Error.captureStackTrace(n, J), !t) throw n;
		return n;
	}, Pr = function(e, r, t, n) {
		var i = e.length, o = n ? n.length : 0;
		if (!i || r.f && !r.l) return t || new x(0);
		var u = !t, f = u || r.i != 2, y = r.i;
		u && (t = new x(i * 3));
		var g = function(we) {
			var le = t.length;
			if (we > le) {
				var ce = new x(Math.max(le * 2, we));
				ce.set(t), t = ce;
			}
		}, a = r.f || 0, h = r.p || 0, d = r.b || 0, P = r.l, z = r.d, A = r.m, M = r.n, j = i * 8;
		do {
			if (!P) {
				a = Y(e, h, 1);
				var D = Y(e, h + 1, 3);
				if (h += 3, D) if (D == 1) P = Ar, z = br, A = 9, M = 5;
				else if (D == 2) {
					var L = Y(e, h, 31) + 257, I = Y(e, h + 10, 15) + 4, s = L + Y(e, h + 5, 31) + 1;
					h += 14;
					for (var l = new x(s), m = new x(19), v = 0; v < I; ++v) m[Oe[v]] = Y(e, h + v * 3, 7);
					h += I * 3;
					for (var w = Be(m), p = (1 << w) - 1, k = Z(m, w, 1), v = 0; v < s;) {
						var c = k[Y(e, h, p)];
						h += c & 15;
						var R = c >> 4;
						if (R < 16) l[v++] = R;
						else {
							var S = 0, b = 0;
							for (R == 16 ? (b = 3 + Y(e, h, 3), h += 2, S = l[v - 1]) : R == 17 ? (b = 3 + Y(e, h, 7), h += 3) : R == 18 && (b = 11 + Y(e, h, 127), h += 7); b--;) l[v++] = S;
						}
					}
					var C = l.subarray(0, L), B = l.subarray(L);
					A = Be(C), M = Be(B), P = Z(C, A, 1), z = Z(B, M, 1);
				} else J(1);
				else {
					var R = Ee(h) + 4, T = e[R - 4] | e[R - 3] << 8, O = R + T;
					if (O > i) {
						y && J(0);
						break;
					}
					f && g(d + T), t.set(e.subarray(R, O), d), r.b = d += T, r.p = h = O * 8, r.f = a;
					continue;
				}
				if (h > j) {
					y && J(0);
					break;
				}
			}
			f && g(d + 131072);
			for (var K = (1 << A) - 1, _ = (1 << M) - 1, W = h;; W = h) {
				var S = P[Ce(e, h) & K], N = S >> 4;
				if (h += S & 15, h > j) {
					y && J(0);
					break;
				}
				if (S || J(2), N < 256) t[d++] = N;
				else if (N == 256) {
					W = h, P = null;
					break;
				} else {
					var F = N - 254;
					if (N > 264) {
						var v = N - 257, E = Se[v];
						F = Y(e, h, (1 << E) - 1) + Ke[v], h += E;
					}
					var V = z[Ce(e, h) & _], Q = V >> 4;
					V || J(3), h += V & 15;
					var B = wr[Q];
					if (Q > 3) {
						var E = Ae[Q];
						B += Ce(e, h) & (1 << E) - 1, h += E;
					}
					if (h > j) {
						y && J(0);
						break;
					}
					f && g(d + 131072);
					var oe = d + F;
					if (d < B) {
						var de = o - B, _e = Math.min(B, oe);
						for (de + d < 0 && J(3); d < _e; ++d) t[d] = n[de + d];
					}
					for (; d < oe; ++d) t[d] = t[d - B];
				}
			}
			r.l = P, r.p = W, r.b = d, r.f = a, P && (a = 1, r.m = A, r.d = z, r.n = M);
		} while (!a);
		return d != t.length && u ? he(t, 0, d) : t.subarray(0, d);
	}, re = function(e, r, t) {
		t <<= r & 7;
		var n = r / 8 | 0;
		e[n] |= t, e[n + 1] |= t >> 8;
	}, ue = function(e, r, t) {
		t <<= r & 7;
		var n = r / 8 | 0;
		e[n] |= t, e[n + 1] |= t >> 8, e[n + 2] |= t >> 16;
	}, $e = function(e, r) {
		for (var t = [], n = 0; n < e.length; ++n) e[n] && t.push({
			s: n,
			f: e[n]
		});
		var i = t.length, o = t.slice();
		if (!i) return {
			t: Qe,
			l: 0
		};
		if (i == 1) {
			var u = new x(t[0].s + 1);
			return u[t[0].s] = 1, {
				t: u,
				l: 1
			};
		}
		t.sort(function(O, L) {
			return O.f - L.f;
		}), t.push({
			s: -1,
			f: 25001
		});
		var f = t[0], y = t[1], g = 0, a = 1, h = 2;
		for (t[0] = {
			s: -1,
			f: f.f + y.f,
			l: f,
			r: y
		}; a != i - 1;) f = t[t[g].f < t[h].f ? g++ : h++], y = t[g != a && t[g].f < t[h].f ? g++ : h++], t[a++] = {
			s: -1,
			f: f.f + y.f,
			l: f,
			r: y
		};
		for (var d = o[0].s, n = 1; n < i; ++n) o[n].s > d && (d = o[n].s);
		var P = new q(d + 1), z = Me(t[a - 1], P, 0);
		if (z > r) {
			var n = 0, A = 0, M = z - r, j = 1 << M;
			for (o.sort(function(L, I) {
				return P[I.s] - P[L.s] || L.f - I.f;
			}); n < i; ++n) {
				var D = o[n].s;
				if (P[D] > r) A += j - (1 << z - P[D]), P[D] = r;
				else break;
			}
			for (A >>= M; A > 0;) {
				var R = o[n].s;
				P[R] < r ? A -= 1 << r - P[R]++ - 1 : ++n;
			}
			for (; n >= 0 && A; --n) {
				var T = o[n].s;
				P[T] == r && (--P[T], ++A);
			}
			z = r;
		}
		return {
			t: new x(P),
			l: z
		};
	}, Me = function(e, r, t) {
		return e.s == -1 ? Math.max(Me(e.l, r, t + 1), Me(e.r, r, t + 1)) : r[e.s] = t;
	}, Ge = function(e) {
		for (var r = e.length; r && !e[--r];);
		for (var t = new q(++r), n = 0, i = e[0], o = 1, u = function(y) {
			t[n++] = y;
		}, f = 1; f <= r; ++f) if (e[f] == i && f != r) ++o;
		else {
			if (!i && o > 2) {
				for (; o > 138; o -= 138) u(32754);
				o > 2 && (u(o > 10 ? o - 11 << 5 | 28690 : o - 3 << 5 | 12305), o = 0);
			} else if (o > 3) {
				for (u(i), --o; o > 6; o -= 6) u(8304);
				o > 2 && (u(o - 3 << 5 | 8208), o = 0);
			}
			for (; o--;) u(i);
			o = 1, i = e[f];
		}
		return {
			c: t.subarray(0, n),
			n: r
		};
	}, ve = function(e, r) {
		for (var t = 0, n = 0; n < r.length; ++n) t += e[n] * r[n];
		return t;
	}, Ye = function(e, r, t) {
		var n = t.length, i = Ee(r + 2);
		e[i] = n & 255, e[i + 1] = n >> 8, e[i + 2] = e[i] ^ 255, e[i + 3] = e[i + 1] ^ 255;
		for (var o = 0; o < n; ++o) e[i + o + 4] = t[o];
		return (i + 4 + n) * 8;
	}, Xe = function(e, r, t, n, i, o, u, f, y, g, a) {
		re(r, a++, t), ++i[256];
		for (var h = $e(i, 15), d = h.t, P = h.l, z = $e(o, 15), A = z.t, M = z.l, j = Ge(d), D = j.c, R = j.n, T = Ge(A), O = T.c, L = T.n, I = new q(19), s = 0; s < D.length; ++s) ++I[D[s] & 31];
		for (var s = 0; s < O.length; ++s) ++I[O[s] & 31];
		for (var l = $e(I, 7), m = l.t, v = l.l, w = 19; w > 4 && !m[Oe[w - 1]]; --w);
		var p = g + 5 << 3, k = ve(i, ne) + ve(o, fe) + u, c = ve(i, d) + ve(o, A) + u + 14 + 3 * w + ve(I, m) + 2 * I[16] + 3 * I[17] + 7 * I[18];
		if (y >= 0 && p <= k && p <= c) return Ye(r, a, e.subarray(y, y + g));
		var S, b, C, B;
		if (re(r, a, 1 + (c < k)), a += 2, c < k) {
			S = Z(d, P, 0), b = d, C = Z(A, M, 0), B = A;
			var K = Z(m, v, 0);
			re(r, a, R - 257), re(r, a + 5, L - 1), re(r, a + 10, w - 4), a += 14;
			for (var s = 0; s < w; ++s) re(r, a + 3 * s, m[Oe[s]]);
			a += 3 * w;
			for (var _ = [D, O], W = 0; W < 2; ++W) for (var N = _[W], s = 0; s < N.length; ++s) {
				var F = N[s] & 31;
				re(r, a, K[F]), a += m[F], F > 15 && (re(r, a, N[s] >> 5 & 127), a += N[s] >> 12);
			}
		} else S = Sr, b = ne, C = kr, B = fe;
		for (var s = 0; s < f; ++s) {
			var E = n[s];
			if (E > 255) {
				var F = E >> 18 & 31;
				ue(r, a, S[F + 257]), a += b[F + 257], F > 7 && (re(r, a, E >> 23 & 31), a += Se[F]);
				var V = E & 31;
				ue(r, a, C[V]), a += B[V], V > 3 && (ue(r, a, E >> 5 & 8191), a += Ae[V]);
			} else ue(r, a, S[E]), a += b[E];
		}
		return ue(r, a, S[256]), a + b[256];
	}, Or = new Pe([
		65540,
		131080,
		131088,
		131104,
		262176,
		1048704,
		1048832,
		2114560,
		2117632
	]), Qe = new x(0), zr = function(e, r, t, n, i, o) {
		var u = o.z || e.length, f = new x(n + u + 5 * (1 + Math.ceil(u / 7e3)) + i), y = f.subarray(n, f.length - i), g = o.l, a = (o.r || 0) & 7;
		if (r) {
			a && (y[0] = o.r >> 3);
			for (var h = Or[r - 1], d = h >> 13, P = h & 8191, z = (1 << t) - 1, A = o.p || new q(32768), M = o.h || new q(z + 1), j = Math.ceil(t / 3), D = 2 * j, R = function(ce) {
				return (e[ce] ^ e[ce + 1] << j ^ e[ce + 2] << D) & z;
			}, T = new Pe(25e3), O = new q(288), L = new q(32), I = 0, s = 0, l = o.i || 0, m = 0, v = o.w || 0, w = 0; l + 2 < u; ++l) {
				var p = R(l), k = l & 32767, c = M[p];
				if (A[k] = c, M[p] = k, v <= l) {
					var S = u - l;
					if ((I > 7e3 || m > 24576) && (S > 423 || !g)) {
						a = Xe(e, y, 0, T, O, L, s, m, w, l - w, a), m = I = s = 0, w = l;
						for (var b = 0; b < 286; ++b) O[b] = 0;
						for (var b = 0; b < 30; ++b) L[b] = 0;
					}
					var C = 2, B = 0, K = P, _ = k - c & 32767;
					if (S > 2 && p == R(l - _)) for (var W = Math.min(d, S) - 1, N = Math.min(32767, l), F = Math.min(258, S); _ <= N && --K && k != c;) {
						if (e[l + C] == e[l + C - _]) {
							for (var E = 0; E < F && e[l + E] == e[l + E - _]; ++E);
							if (E > C) {
								if (C = E, B = _, E > W) break;
								for (var V = Math.min(_, E - 2), Q = 0, b = 0; b < V; ++b) {
									var oe = l - _ + b & 32767, de = oe - A[oe] & 32767;
									de > Q && (Q = de, c = oe);
								}
							}
						}
						k = c, c = A[k], _ += k - c & 32767;
					}
					if (B) {
						T[m++] = 268435456 | ze[C] << 18 | qe[B];
						var _e = ze[C] & 31, we = qe[B] & 31;
						s += Se[_e] + Ae[we], ++O[257 + _e], ++L[we], v = l + C, ++I;
					} else T[m++] = e[l], ++O[e[l]];
				}
			}
			for (l = Math.max(l, v); l < u; ++l) T[m++] = e[l], ++O[e[l]];
			a = Xe(e, y, g, T, O, L, s, m, w, l - w, a), g || (o.r = a & 7 | y[a / 8 | 0] << 3, a -= 7, o.h = M, o.p = A, o.i = l, o.w = v);
		} else {
			for (var l = o.w || 0; l < u + g; l += 65535) {
				var le = l + 65535;
				le >= u && (y[a / 8 | 0] = g, le = u), a = Ye(y, a + 1, e.subarray(l, le));
			}
			o.i = u;
		}
		return he(f, 0, n + Ee(a) + i);
	}, Ir = (function() {
		for (var e = /* @__PURE__ */ new Int32Array(256), r = 0; r < 256; ++r) {
			for (var t = r, n = 9; --n;) t = (t & 1 && -306674912) ^ t >>> 1;
			e[r] = t;
		}
		return e;
	})(), Br = function() {
		var e = -1;
		return {
			p: function(r) {
				for (var t = e, n = 0; n < r.length; ++n) t = Ir[t & 255 ^ r[n]] ^ t >>> 8;
				e = t;
			},
			d: function() {
				return ~e;
			}
		};
	}, Cr = function(e, r, t, n, i) {
		if (!i && (i = { l: 1 }, r.dictionary)) {
			var o = r.dictionary.subarray(-32768), u = new x(o.length + e.length);
			u.set(o), u.set(e, o.length), e = u, i.w = o.length;
		}
		return zr(e, r.level == null ? 6 : r.level, r.mem == null ? i.l ? Math.ceil(Math.max(8, Math.min(13, Math.log(e.length))) * 1.5) : 20 : 12 + r.mem, t, n, i);
	}, Ze = function(e, r) {
		var t = {};
		for (var n in e) t[n] = e[n];
		for (var n in r) t[n] = r[n];
		return t;
	}, ee = function(e, r) {
		return e[r] | e[r + 1] << 8;
	}, X = function(e, r) {
		return (e[r] | e[r + 1] << 8 | e[r + 2] << 16 | e[r + 3] << 24) >>> 0;
	}, Re = function(e, r) {
		return X(e, r) + X(e, r + 4) * 4294967296;
	}, H = function(e, r, t) {
		for (; t; ++r) e[r] = t, t >>>= 8;
	};
	function Er(e, r) {
		return Cr(e, r || {}, 0, 0);
	}
	function $r(e, r) {
		return Pr(e, { i: 2 }, r && r.out, r && r.dictionary);
	}
	var er = function(e, r, t, n) {
		for (var i in e) {
			var o = e[i], u = r + i, f = n;
			Array.isArray(o) && (f = Ze(n, o[1]), o = o[0]), o instanceof x ? t[u] = [o, f] : (t[u += "/"] = [new x(0), f], er(o, u, t, n));
		}
	}, rr = typeof TextEncoder < "u" && new TextEncoder(), Te = typeof TextDecoder < "u" && new TextDecoder();
	try {
		Te.decode(Qe, { stream: !0 });
	} catch {}
	var Rr = function(e) {
		for (var r = "", t = 0;;) {
			var n = e[t++], i = (n > 127) + (n > 223) + (n > 239);
			if (t + i > e.length) return {
				s: r,
				r: he(e, t - 1)
			};
			i ? i == 3 ? (n = ((n & 15) << 18 | (e[t++] & 63) << 12 | (e[t++] & 63) << 6 | e[t++] & 63) - 65536, r += String.fromCharCode(55296 | n >> 10, 56320 | n & 1023)) : i & 1 ? r += String.fromCharCode((n & 31) << 6 | e[t++] & 63) : r += String.fromCharCode((n & 15) << 12 | (e[t++] & 63) << 6 | e[t++] & 63) : r += String.fromCharCode(n);
		}
	};
	function ke(e, r) {
		if (r) {
			for (var t = new x(e.length), n = 0; n < e.length; ++n) t[n] = e.charCodeAt(n);
			return t;
		}
		if (rr) return rr.encode(e);
		for (var i = e.length, o = new x(e.length + (e.length >> 1)), u = 0, f = function(a) {
			o[u++] = a;
		}, n = 0; n < i; ++n) {
			if (u + 5 > o.length) {
				var y = new x(u + 8 + (i - n << 1));
				y.set(o), o = y;
			}
			var g = e.charCodeAt(n);
			g < 128 || r ? f(g) : g < 2048 ? (f(192 | g >> 6), f(128 | g & 63)) : g > 55295 && g < 57344 ? (g = 65536 + (g & 1047552) | e.charCodeAt(++n) & 1023, f(240 | g >> 18), f(128 | g >> 12 & 63), f(128 | g >> 6 & 63), f(128 | g & 63)) : (f(224 | g >> 12), f(128 | g >> 6 & 63), f(128 | g & 63));
		}
		return he(o, 0, u);
	}
	function tr(e, r) {
		if (r) {
			for (var t = "", n = 0; n < e.length; n += 16384) t += String.fromCharCode.apply(null, e.subarray(n, n + 16384));
			return t;
		} else {
			if (Te) return Te.decode(e);
			var i = Rr(e), o = i.s, t = i.r;
			return t.length && J(8), o;
		}
	}
	var Tr = function(e, r) {
		return r + 30 + ee(e, r + 26) + ee(e, r + 28);
	}, xr = function(e, r, t) {
		var n = ee(e, r + 28), i = tr(e.subarray(r + 46, r + 46 + n), !(ee(e, r + 8) & 2048)), o = r + 46 + n, u = X(e, r + 20), f = t && u == 4294967295 ? jr(e, o) : [
			u,
			X(e, r + 24),
			X(e, r + 42)
		], y = f[0], g = f[1], a = f[2];
		return [
			ee(e, r + 10),
			y,
			g,
			i,
			o + ee(e, r + 30) + ee(e, r + 32),
			a
		];
	}, jr = function(e, r) {
		for (; ee(e, r) != 1; r += 4 + ee(e, r + 2));
		return [
			Re(e, r + 12),
			Re(e, r + 4),
			Re(e, r + 20)
		];
	}, xe = function(e) {
		var r = 0;
		if (e) for (var t in e) {
			var n = e[t].length;
			n > 65535 && J(9), r += n + 4;
		}
		return r;
	}, nr = function(e, r, t, n, i, o, u, f) {
		var y = n.length, g = t.extra, a = f && f.length, h = xe(g);
		H(e, r, u != null ? 33639248 : 67324752), r += 4, u != null && (e[r++] = 20, e[r++] = t.os), e[r] = 20, r += 2, e[r++] = t.flag << 1 | (o < 0 && 8), e[r++] = i && 8, e[r++] = t.compression & 255, e[r++] = t.compression >> 8;
		var d = new Date(t.mtime == null ? Date.now() : t.mtime), P = d.getFullYear() - 1980;
		if ((P < 0 || P > 119) && J(10), H(e, r, P << 25 | d.getMonth() + 1 << 21 | d.getDate() << 16 | d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1), r += 4, o != -1 && (H(e, r, t.crc), H(e, r + 4, o < 0 ? -o - 2 : o), H(e, r + 8, t.size)), H(e, r + 12, y), H(e, r + 14, h), r += 16, u != null && (H(e, r, a), H(e, r + 6, t.attrs), H(e, r + 10, u), r += 14), e.set(n, r), r += y, h) for (var z in g) {
			var A = g[z], M = A.length;
			H(e, r, +z), H(e, r + 2, M), e.set(A, r + 4), r += 4 + M;
		}
		return a && (e.set(f, r), r += a), r;
	}, Lr = function(e, r, t, n, i) {
		H(e, r, 101010256), H(e, r + 8, t), H(e, r + 10, t), H(e, r + 12, n), H(e, r + 16, i);
	};
	function Nr(e, r) {
		r || (r = {});
		var t = {}, n = [];
		er(e, "", t, r);
		var i = 0, o = 0;
		for (var u in t) {
			var f = t[u], y = f[0], g = f[1], a = g.level == 0 ? 0 : 8, h = ke(u), d = h.length, P = g.comment, z = P && ke(P), A = z && z.length, M = xe(g.extra);
			d > 65535 && J(11);
			var j = a ? Er(y, g) : y, D = j.length, R = Br();
			R.p(y), n.push(Ze(g, {
				size: y.length,
				crc: R.d(),
				c: j,
				f: h,
				m: z,
				u: d != u.length || z && P.length != A,
				o: i,
				compression: a
			})), i += 30 + d + M + D, o += 76 + 2 * (d + M) + (A || 0) + D;
		}
		for (var T = new x(o + 22), O = i, L = o - i, I = 0; I < n.length; ++I) {
			var h = n[I];
			nr(T, h.o, h, h.f, h.u, h.c.length);
			var s = 30 + h.f.length + xe(h.extra);
			T.set(h.c, h.o + s), nr(T, i, h, h.f, h.u, h.c.length, h.o, h.m), i += 16 + s + (h.m ? h.m.length : 0);
		}
		return Lr(T, i, n.length, L, O), T;
	}
	function Ur(e, r) {
		for (var t = {}, n = e.length - 22; X(e, n) != 101010256; --n) (!n || e.length - n > 65558) && J(13);
		var i = ee(e, n + 8);
		if (!i) return {};
		var o = X(e, n + 16), u = o == 4294967295 || i == 65535;
		if (u) {
			var f = X(e, n - 12);
			u = X(e, f) == 101075792, u && (i = X(e, f + 32), o = X(e, f + 48));
		}
		for (var y = r && r.filter, g = 0; g < i; ++g) {
			var a = xr(e, o, u), h = a[0], d = a[1], P = a[2], z = a[3], A = a[4], M = a[5], j = Tr(e, M);
			o = A, (!y || y({
				name: z,
				size: d,
				originalSize: P,
				compression: h
			})) && (h ? h == 8 ? t[z] = $r(e.subarray(j, j + d), { out: new x(P) }) : J(14, "unknown compression type " + h) : t[z] = he(e, j, j + d));
		}
		return t;
	}
	var Fr = Object.create, ir = Object.defineProperty, Dr = Object.getOwnPropertyDescriptor, Wr = Object.getOwnPropertyNames, Hr = Object.getPrototypeOf, Jr = Object.prototype.hasOwnProperty, je = (e, r) => () => {
		try {
			return r || e((r = { exports: {} }).exports, r), r.exports;
		} catch (t) {
			throw r = 0, t;
		}
	}, Kr = (e, r, t, n) => {
		if (r && typeof r == "object" || typeof r == "function") for (let i of Wr(r)) !Jr.call(e, i) && i !== t && ir(e, i, {
			get: () => r[i],
			enumerable: !(n = Dr(r, i)) || n.enumerable
		});
		return e;
	}, Vr = (e, r, t) => (t = e != null ? Fr(Hr(e)) : {}, Kr(r || !e || !e.__esModule ? ir(t, "default", {
		value: e,
		enumerable: !0
	}) : t, e)), qr = je(() => {}), Gr = je(() => {}), Le = Vr(je((e, r) => {
		(function() {
			"use strict";
			var t = "input is invalid type", n = typeof window == "object", i = n ? window : {};
			i.JS_SHA256_NO_WINDOW && (n = !1);
			var o = !n && typeof self == "object", u = !i.JS_SHA256_NO_NODE_JS && !1;
			u ? i = globalThis : o && (i = self);
			var f = !i.JS_SHA256_NO_COMMON_JS && typeof r == "object" && r.exports, y = typeof define == "function" && define.amd, g = !i.JS_SHA256_NO_ARRAY_BUFFER && typeof ArrayBuffer < "u", a = "0123456789abcdef".split(""), h = [
				-2147483648,
				8388608,
				32768,
				128
			], d = [
				24,
				16,
				8,
				0
			], P = [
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
			], z = [
				"hex",
				"array",
				"digest",
				"arrayBuffer"
			], A = [];
			(i.JS_SHA256_NO_NODE_JS || !Array.isArray) && (Array.isArray = function(s) {
				return Object.prototype.toString.call(s) === "[object Array]";
			}), g && (i.JS_SHA256_NO_ARRAY_BUFFER_IS_VIEW || !ArrayBuffer.isView) && (ArrayBuffer.isView = function(s) {
				return typeof s == "object" && s.buffer && s.buffer.constructor === ArrayBuffer;
			});
			var M = function(s, l) {
				return function(m) {
					return new O(l, !0).update(m)[s]();
				};
			}, j = function(s) {
				var l = M("hex", s);
				u && (l = D(l, s)), l.create = function() {
					return new O(s);
				}, l.update = function(w) {
					return l.create().update(w);
				};
				for (var m = 0; m < z.length; ++m) {
					var v = z[m];
					l[v] = M(v, s);
				}
				return l;
			}, D = function(s, l) {
				var m = qr(), v = Gr().Buffer, w = l ? "sha224" : "sha256", p;
				v.from && !i.JS_SHA256_NO_BUFFER_FROM ? p = v.from : p = function(c) {
					return new v(c);
				};
				var k = function(c) {
					if (typeof c == "string") return m.createHash(w).update(c, "utf8").digest("hex");
					if (c == null) throw new Error(t);
					return c.constructor === ArrayBuffer && (c = new Uint8Array(c)), Array.isArray(c) || ArrayBuffer.isView(c) || c.constructor === v ? m.createHash(w).update(p(c)).digest("hex") : s(c);
				};
				return k;
			}, R = function(s, l) {
				return function(m, v) {
					return new L(m, l, !0).update(v)[s]();
				};
			}, T = function(s) {
				var l = R("hex", s);
				l.create = function(w) {
					return new L(w, s);
				}, l.update = function(w, p) {
					return l.create(w).update(p);
				};
				for (var m = 0; m < z.length; ++m) {
					var v = z[m];
					l[v] = R(v, s);
				}
				return l;
			};
			function O(s, l) {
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
			O.prototype.update = function(s) {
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
					for (var v, w = 0, p, k = s.length, c = this.blocks; w < k;) {
						if (this.hashed && (this.hashed = !1, c[0] = this.block, this.block = c[16] = c[1] = c[2] = c[3] = c[4] = c[5] = c[6] = c[7] = c[8] = c[9] = c[10] = c[11] = c[12] = c[13] = c[14] = c[15] = 0), l) for (p = this.start; w < k && p < 64; ++w) c[p >>> 2] |= s[w] << d[p++ & 3];
						else for (p = this.start; w < k && p < 64; ++w) v = s.charCodeAt(w), v < 128 ? c[p >>> 2] |= v << d[p++ & 3] : v < 2048 ? (c[p >>> 2] |= (192 | v >>> 6) << d[p++ & 3], c[p >>> 2] |= (128 | v & 63) << d[p++ & 3]) : v < 55296 || v >= 57344 ? (c[p >>> 2] |= (224 | v >>> 12) << d[p++ & 3], c[p >>> 2] |= (128 | v >>> 6 & 63) << d[p++ & 3], c[p >>> 2] |= (128 | v & 63) << d[p++ & 3]) : (v = 65536 + ((v & 1023) << 10 | s.charCodeAt(++w) & 1023), c[p >>> 2] |= (240 | v >>> 18) << d[p++ & 3], c[p >>> 2] |= (128 | v >>> 12 & 63) << d[p++ & 3], c[p >>> 2] |= (128 | v >>> 6 & 63) << d[p++ & 3], c[p >>> 2] |= (128 | v & 63) << d[p++ & 3]);
						this.lastByteIndex = p, this.bytes += p - this.start, p >= 64 ? (this.block = c[16], this.start = p - 64, this.hash(), this.hashed = !0) : this.start = p;
					}
					return this.bytes > 4294967295 && (this.hBytes += this.bytes / 4294967296 << 0, this.bytes = this.bytes % 4294967296), this;
				}
			}, O.prototype.finalize = function() {
				if (!this.finalized) {
					this.finalized = !0;
					var s = this.blocks, l = this.lastByteIndex;
					s[16] = this.block, s[l >>> 2] |= h[l & 3], this.block = s[16], l >= 56 && (this.hashed || this.hash(), s[0] = this.block, s[16] = s[1] = s[2] = s[3] = s[4] = s[5] = s[6] = s[7] = s[8] = s[9] = s[10] = s[11] = s[12] = s[13] = s[14] = s[15] = 0), s[14] = this.hBytes << 3 | this.bytes >>> 29, s[15] = this.bytes << 3, this.hash();
				}
			}, O.prototype.hash = function() {
				var s = this.h0, l = this.h1, m = this.h2, v = this.h3, w = this.h4, p = this.h5, k = this.h6, c = this.h7, S = this.blocks, b, C, B, K, _, W, N, F, E, V, Q;
				for (b = 16; b < 64; ++b) _ = S[b - 15], C = (_ >>> 7 | _ << 25) ^ (_ >>> 18 | _ << 14) ^ _ >>> 3, _ = S[b - 2], B = (_ >>> 17 | _ << 15) ^ (_ >>> 19 | _ << 13) ^ _ >>> 10, S[b] = S[b - 16] + C + S[b - 7] + B << 0;
				for (Q = l & m, b = 0; b < 64; b += 4) this.first ? (this.is224 ? (F = 300032, _ = S[0] - 1413257819, c = _ - 150054599 << 0, v = _ + 24177077 << 0) : (F = 704751109, _ = S[0] - 210244248, c = _ - 1521486534 << 0, v = _ + 143694565 << 0), this.first = !1) : (C = (s >>> 2 | s << 30) ^ (s >>> 13 | s << 19) ^ (s >>> 22 | s << 10), B = (w >>> 6 | w << 26) ^ (w >>> 11 | w << 21) ^ (w >>> 25 | w << 7), F = s & l, K = F ^ s & m ^ Q, N = w & p ^ ~w & k, _ = c + B + N + P[b] + S[b], W = C + K, c = v + _ << 0, v = _ + W << 0), C = (v >>> 2 | v << 30) ^ (v >>> 13 | v << 19) ^ (v >>> 22 | v << 10), B = (c >>> 6 | c << 26) ^ (c >>> 11 | c << 21) ^ (c >>> 25 | c << 7), E = v & s, K = E ^ v & l ^ F, N = c & w ^ ~c & p, _ = k + B + N + P[b + 1] + S[b + 1], W = C + K, k = m + _ << 0, m = _ + W << 0, C = (m >>> 2 | m << 30) ^ (m >>> 13 | m << 19) ^ (m >>> 22 | m << 10), B = (k >>> 6 | k << 26) ^ (k >>> 11 | k << 21) ^ (k >>> 25 | k << 7), V = m & v, K = V ^ m & s ^ E, N = k & c ^ ~k & w, _ = p + B + N + P[b + 2] + S[b + 2], W = C + K, p = l + _ << 0, l = _ + W << 0, C = (l >>> 2 | l << 30) ^ (l >>> 13 | l << 19) ^ (l >>> 22 | l << 10), B = (p >>> 6 | p << 26) ^ (p >>> 11 | p << 21) ^ (p >>> 25 | p << 7), Q = l & m, K = Q ^ l & v ^ V, N = p & k ^ ~p & c, _ = w + B + N + P[b + 3] + S[b + 3], W = C + K, w = s + _ << 0, s = _ + W << 0, this.chromeBugWorkAround = !0;
				this.h0 = this.h0 + s << 0, this.h1 = this.h1 + l << 0, this.h2 = this.h2 + m << 0, this.h3 = this.h3 + v << 0, this.h4 = this.h4 + w << 0, this.h5 = this.h5 + p << 0, this.h6 = this.h6 + k << 0, this.h7 = this.h7 + c << 0;
			}, O.prototype.hex = function() {
				this.finalize();
				var s = this.h0, l = this.h1, m = this.h2, v = this.h3, w = this.h4, p = this.h5, k = this.h6, c = this.h7, S = a[s >>> 28 & 15] + a[s >>> 24 & 15] + a[s >>> 20 & 15] + a[s >>> 16 & 15] + a[s >>> 12 & 15] + a[s >>> 8 & 15] + a[s >>> 4 & 15] + a[s & 15] + a[l >>> 28 & 15] + a[l >>> 24 & 15] + a[l >>> 20 & 15] + a[l >>> 16 & 15] + a[l >>> 12 & 15] + a[l >>> 8 & 15] + a[l >>> 4 & 15] + a[l & 15] + a[m >>> 28 & 15] + a[m >>> 24 & 15] + a[m >>> 20 & 15] + a[m >>> 16 & 15] + a[m >>> 12 & 15] + a[m >>> 8 & 15] + a[m >>> 4 & 15] + a[m & 15] + a[v >>> 28 & 15] + a[v >>> 24 & 15] + a[v >>> 20 & 15] + a[v >>> 16 & 15] + a[v >>> 12 & 15] + a[v >>> 8 & 15] + a[v >>> 4 & 15] + a[v & 15] + a[w >>> 28 & 15] + a[w >>> 24 & 15] + a[w >>> 20 & 15] + a[w >>> 16 & 15] + a[w >>> 12 & 15] + a[w >>> 8 & 15] + a[w >>> 4 & 15] + a[w & 15] + a[p >>> 28 & 15] + a[p >>> 24 & 15] + a[p >>> 20 & 15] + a[p >>> 16 & 15] + a[p >>> 12 & 15] + a[p >>> 8 & 15] + a[p >>> 4 & 15] + a[p & 15] + a[k >>> 28 & 15] + a[k >>> 24 & 15] + a[k >>> 20 & 15] + a[k >>> 16 & 15] + a[k >>> 12 & 15] + a[k >>> 8 & 15] + a[k >>> 4 & 15] + a[k & 15];
				return this.is224 || (S += a[c >>> 28 & 15] + a[c >>> 24 & 15] + a[c >>> 20 & 15] + a[c >>> 16 & 15] + a[c >>> 12 & 15] + a[c >>> 8 & 15] + a[c >>> 4 & 15] + a[c & 15]), S;
			}, O.prototype.toString = O.prototype.hex, O.prototype.digest = function() {
				this.finalize();
				var s = this.h0, l = this.h1, m = this.h2, v = this.h3, w = this.h4, p = this.h5, k = this.h6, c = this.h7, S = [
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
					k >>> 24 & 255,
					k >>> 16 & 255,
					k >>> 8 & 255,
					k & 255
				];
				return this.is224 || S.push(c >>> 24 & 255, c >>> 16 & 255, c >>> 8 & 255, c & 255), S;
			}, O.prototype.array = O.prototype.digest, O.prototype.arrayBuffer = function() {
				this.finalize();
				var s = /* @__PURE__ */ new ArrayBuffer(this.is224 ? 28 : 32), l = new DataView(s);
				return l.setUint32(0, this.h0), l.setUint32(4, this.h1), l.setUint32(8, this.h2), l.setUint32(12, this.h3), l.setUint32(16, this.h4), l.setUint32(20, this.h5), l.setUint32(24, this.h6), this.is224 || l.setUint32(28, this.h7), s;
			};
			function L(s, l, m) {
				var v, w = typeof s;
				if (w === "string") {
					var p = [], k = s.length, c = 0, S;
					for (v = 0; v < k; ++v) S = s.charCodeAt(v), S < 128 ? p[c++] = S : S < 2048 ? (p[c++] = 192 | S >>> 6, p[c++] = 128 | S & 63) : S < 55296 || S >= 57344 ? (p[c++] = 224 | S >>> 12, p[c++] = 128 | S >>> 6 & 63, p[c++] = 128 | S & 63) : (S = 65536 + ((S & 1023) << 10 | s.charCodeAt(++v) & 1023), p[c++] = 240 | S >>> 18, p[c++] = 128 | S >>> 12 & 63, p[c++] = 128 | S >>> 6 & 63, p[c++] = 128 | S & 63);
					s = p;
				} else if (w === "object") {
					if (s === null) throw new Error(t);
					if (g && s.constructor === ArrayBuffer) s = new Uint8Array(s);
					else if (!Array.isArray(s) && (!g || !ArrayBuffer.isView(s))) throw new Error(t);
				} else throw new Error(t);
				s.length > 64 && (s = new O(l, !0).update(s).array());
				var b = [], C = [];
				for (v = 0; v < 64; ++v) {
					var B = s[v] || 0;
					b[v] = 92 ^ B, C[v] = 54 ^ B;
				}
				O.call(this, l, m), this.update(C), this.oKeyPad = b, this.inner = !0, this.sharedMemory = m;
			}
			L.prototype = new O(), L.prototype.finalize = function() {
				if (O.prototype.finalize.call(this), this.inner) {
					this.inner = !1;
					var s = this.array();
					O.call(this, this.is224, this.sharedMemory), this.update(this.oKeyPad), this.update(s), O.prototype.finalize.call(this);
				}
			};
			var I = j();
			I.sha256 = I, I.sha224 = j(!0), I.sha256.hmac = T(), I.sha224.hmac = T(!0), f ? r.exports = I : (i.sha256 = I.sha256, i.sha224 = I.sha224, y && define(function() {
				return I;
			}));
		})();
	})(), 1).sha256;
	function ar(e = "") {
		const r = String(e || ""), t = r.lastIndexOf("."), n = Math.max(r.lastIndexOf("/"), r.lastIndexOf("\\"));
		return t === -1 || t < n ? "" : r.slice(t).toLowerCase();
	}
	const ge = "local/", Yr = "session-local-source", Xr = /* @__PURE__ */ new Map([
		[".png", "image/png"],
		[".jpg", "image/jpeg"],
		[".jpeg", "image/jpeg"],
		[".webp", "image/webp"],
		[".gif", "image/gif"]
	]);
	function sr(e = "") {
		return Xr.get(ar(e)) || "";
	}
	function Qr(e = "") {
		const r = ie(e);
		return !r.startsWith("local/") || r.includes("..") || !sr(r) || r.split("/").some((t) => !t || t === "." || /[\p{Cc}]/u.test(t)) ? "" : r;
	}
	function Zr(e, r = "source") {
		return String(e || "").trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "").replace(/\s+/g, " ").split("/").filter(Boolean).join("-").trim() || r;
	}
	function ie(e = "") {
		return String(e || "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
	}
	function et(e = "") {
		return ie(e).split("/").filter(Boolean)[1] || "";
	}
	function rt(e = "") {
		const r = ie(e).replace(/\/+$/, "");
		if (!r.startsWith("local/") || r.includes("..")) return "";
		const t = r.split("/").filter(Boolean);
		return t.length < 2 ? "" : t.length === 2 ? ge : `${ge}${t[1]}/`;
	}
	function tt(e = "") {
		const r = ie(e), t = rt(r);
		return !t || !r.startsWith(t) ? "" : r.slice(t.length);
	}
	function or(e = "", r = "source") {
		const t = ie(e).replace(/\/+$/, "");
		return t === "local" ? ge : t.startsWith("local/") && !t.includes("..") && t.split("/").filter(Boolean).length >= 2 ? `${t}/` : `${ge}${Zr(r, "source")}/`;
	}
	function nt(e = "") {
		const r = ie(e).replace(/^\/+|\/+$/g, "");
		return !r || r.includes("..") ? "" : r;
	}
	function it(e = []) {
		const r = /* @__PURE__ */ new Set();
		return e.forEach((t) => {
			const n = String(t?.relativePath || "").split("/").filter(Boolean).slice(0, -1);
			n.forEach((i, o) => {
				r.add(n.slice(0, o + 1).join("/"));
			});
		}), Array.from(r).sort((t, n) => t.localeCompare(n, "zh-CN"));
	}
	function at(e = {}, r = "") {
		return Object.prototype.hasOwnProperty.call(e, "originalContent") ? e.originalContent === null ? null : typeof e.originalContent == "string" ? e.originalContent : r : r;
	}
	function Ne(e = {}) {
		if (!e || typeof e != "object") return null;
		const r = ie(e.path || e.publicPath || "");
		if (!r.startsWith("local/") || r.includes("..")) return null;
		const t = String(e.name || "").trim() || r.split("/").pop() || "file", n = {
			path: r,
			publicPath: r,
			relativePath: ie(e.relativePath || tt(r) || t) || t,
			name: t,
			source: Yr,
			extension: ar(r),
			rootPath: or(e.rootPath, et(r) || "source")
		};
		if (e.kind === "image") return !Qr(r) || e.mimeType !== sr(r) || !Number.isSafeInteger(e.sizeBytes) || e.sizeBytes < 1 || typeof e.blobId != "string" || !e.blobId ? null : {
			...n,
			kind: "image",
			mimeType: e.mimeType,
			sizeBytes: e.sizeBytes,
			blobId: e.blobId
		};
		const i = typeof e.content == "string" ? e.content : "";
		return {
			...n,
			sizeBytes: Math.max(0, Number(e.sizeBytes) || new TextEncoder().encode(i).length),
			content: i,
			originalContent: at(e, i),
			...typeof e.originalGroupHash == "string" ? { originalGroupHash: e.originalGroupHash } : {},
			...typeof e.originalRelativePath == "string" ? { originalRelativePath: e.originalRelativePath } : {}
		};
	}
	function st({ sourceId: e, label: r, rootPath: t, importedAt: n, files: i, directories: o } = {}) {
		const u = String(r || "").trim() || "source", f = Array.isArray(i) ? i.map(Ne).filter((y) => y !== null) : [];
		return {
			sourceId: String(e || "").trim(),
			label: u,
			rootPath: or(t, u),
			importedAt: Number.isFinite(Number(n)) ? Number(n) : Date.now(),
			files: f,
			directories: Array.from(/* @__PURE__ */ new Set([...Array.isArray(o) ? o.map(nt).filter(Boolean) : [], ...it(f)])).sort((y, g) => y.localeCompare(g, "zh-CN"))
		};
	}
	function ot(e = []) {
		return Array.isArray(e) ? e.map((r) => {
			if (!r || typeof r != "object") return null;
			const t = String(r.sourceId || "").trim();
			if (!t) return null;
			const n = Array.isArray(r.files) ? r.files.map(Ne).filter((i) => i !== null) : [];
			return st({
				sourceId: t,
				label: r.label,
				rootPath: r.rootPath,
				importedAt: r.importedAt,
				files: n,
				directories: r.directories
			});
		}).filter((r) => r !== null).filter((r) => r.files.length || r.directories.length || r.rootPath) : [];
	}
	function lt(e = []) {
		const r = ot(e), t = /* @__PURE__ */ new Set(), n = /* @__PURE__ */ new Set([ge]), i = /* @__PURE__ */ new Set(), o = /* @__PURE__ */ new Set(), u = [];
		return r.forEach((f) => {
			const y = String(f?.sourceId || "").trim(), g = String(f?.rootPath || "").trim();
			y ? i.has(y) ? u.push(`duplicate_source_id:${y}`) : i.add(y) : u.push("missing_source_id"), g ? o.has(g) ? u.push(`duplicate_root_path:${g}`) : (o.add(g), n.add(g)) : u.push("missing_root_path"), (Array.isArray(f?.directories) ? f.directories : []).forEach((a) => {
				const h = `${g}${String(a || "").replace(/\/+$/, "")}/`;
				n.add(h);
			}), (Array.isArray(f?.files) ? f.files : []).forEach((a) => {
				const h = String(a?.publicPath || a?.path || "").trim();
				if (!h) {
					u.push("missing_file_path");
					return;
				}
				if (t.has(h)) {
					u.push(`duplicate_file_path:${h}`);
					return;
				}
				t.add(h), h.startsWith(g) || u.push(`file_outside_root:${h}`);
				const d = String(a?.relativePath || "").trim();
				d && h.slice(g.length) !== d && u.push(`relative_path_mismatch:${h}`);
			});
		}), t.forEach((f) => {
			const y = f.split("/");
			let g = "";
			for (let a = 0; a < y.length - 1; a += 1) g = g ? `${g}${y[a]}/` : `${y[a]}/`, t.has(g.replace(/\/+$/, "")) && u.push(`file_directory_conflict:${g}`);
		}), n.forEach((f) => {
			const y = String(f || "").replace(/\/+$/, "");
			y && t.has(y) && u.push(`file_directory_conflict:${y}`);
		}), {
			ok: u.length === 0,
			errors: u
		};
	}
	function ct(e = []) {
		return lt(e);
	}
	const ft = "design.md", ht = "work.md", lr = Object.freeze({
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
		assetOptions: "请检查图片处理选项：画质为 0 到 1，最长边为正整数。保留原图时请勿指定画质和尺寸。",
		assetBatch: "请为每张图片填写不同的图片键和工作区路径。批量设置时，请把处理选项放在对应图片上。",
		assetUnsupported: "当前浏览器无法生成 WebP，请选择保留原图。",
		assetDecode: "图片无法解码，请检查原图。",
		damagedAsset: (e, r) => `第 ${e} 张图片${r ? `（${r}）` : ""}的资料损坏。原记录保留在角色卡中，可替换或移除。`,
		assetMissing: "找不到这个图片键的原图。",
		assetDraftNote: "草稿已更新，写回角色卡后生效",
		assetReceipt: ({ unchanged: e, results: r }) => {
			if (e) return lr.assetDraftUnchanged;
			if (!Array.isArray(r)) return lr.assetDraftNote;
			const t = r.reduce((i, o) => i + o.originalSize, 0), n = r.reduce((i, o) => i + o.asset.size, 0);
			return `已准备 ${r.length} 张图片（${Math.ceil(t / 1024)} KB → ${Math.ceil(n / 1024)} KB），写回角色卡后生效`;
		},
		assetTotal: (e) => `这张卡的草稿图片合计 ${Math.ceil(e / 1024)} KB`,
		assetPreparedLine: (e, r, t) => `${e}：${Math.ceil(r / 1024)} KB → ${Math.ceil(t / 1024)} KB`,
		assetRetained: {
			unsupported: "浏览器不支持 WebP 转换，保留原图",
			animated: "保留动画格式",
			"not-smaller": "转换后没有变小，保留原图"
		},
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
			[ft]: "设计方案",
			[ht]: "制作记录",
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
		greetingsEditing: "请先关闭酒馆的备用开场白窗口，等酒馆保存后再写回这条开场白。草稿已保留。",
		greetingGap: "新开场白请接在现有序号之后",
		unconfirmed: "未能确认写回结果，请重新读取酒馆中的内容",
		noFiles: "请指定要写回的文件",
		unsupportedSetting: "card.json 只编辑名称、标签、作者、版本和主世界书，正文与条目请编辑对应文件",
		help: "文件在工作区编辑，写回后才修改角色卡。",
		failed: "部分文件未写回",
		unchanged: "内容没有变化"
	});
	function ut(e) {
		return new Map(e.flatMap((r) => r.files.filter((t) => t.kind === "image").map((t) => [t.blobId, t])));
	}
	const pe = {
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
			const [n, i] = r >= 1e6 ? ["MB", 1e6] : r >= 1e3 ? ["kB", 1e3] : ["B", 1], o = (u) => Number((u / i).toFixed(1));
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
	}, cr = "PlanWrite", Ue = Object.freeze({
		pending: "待办",
		in_progress: "进行中",
		completed: "已完成"
	}), fr = 12, hr = 160;
	function be(e) {
		return Array.isArray(e) && e.length <= fr && e.every((r) => r && typeof r == "object" && Object.keys(r).length === 2 && typeof r.content == "string" && r.content.trim().length > 0 && r.content.length <= hr && !/[\r\n]/u.test(r.content) && typeof r.status == "string" && Object.hasOwn(Ue, r.status));
	}
	const vt = {
		type: "function",
		function: {
			name: cr,
			description: [
				"Save the current task checklist. Each successful write replaces the previous checklist.",
				"Update promptly when a stage finishes or the approach changes.",
				"When moving to the next step, mark the finished step complete and the next step in progress in one write.",
				"Before giving the final reply, update the checklist if it differs from the actual progress. Leave unfinished steps unchecked and explain in the reply what remains and why.",
				"Returns {ok:true} after saving. Validation or save failures return ok:false, error and message, and leave the previous checklist unchanged."
			].join(`
`),
			parameters: {
				type: "object",
				properties: { steps: {
					type: "array",
					maxItems: fr,
					description: "Complete checklist in execution order. An empty list clears the plan.",
					items: {
						type: "object",
						properties: {
							content: {
								type: "string",
								maxLength: hr,
								description: "A short, single-line Chinese step name shown to the user."
							},
							status: {
								type: "string",
								enum: Object.keys(Ue)
							}
						},
						required: ["content", "status"],
						additionalProperties: !1
					}
				} },
				required: ["steps"],
				additionalProperties: !1
			}
		}
	}, gt = {
		active: Ue.in_progress,
		completed: "目标已达成",
		waiting: "等待你的答复",
		blocked: "暂时无法继续"
	}, Fe = (e, r = 320) => ({
		type: "string",
		minLength: 1,
		maxLength: r,
		description: e
	}), ae = {
		goal: Fe("The result the user wants, including essential constraints, in one line."),
		criteria: {
			type: "array",
			maxItems: 8,
			description: "Distinct checks in a fixed order. Omit for routine work. Mark each met only after verifying the result.",
			items: {
				type: "object",
				additionalProperties: !1,
				required: ["title", "met"],
				properties: {
					title: Fe("One observable condition for success.", 160),
					met: { type: "boolean" }
				}
			}
		},
		steps: {
			...vt.function.parameters.properties.steps,
			minItems: 1,
			description: "Actions in work order, at most one in progress. Update as the approach changes."
		},
		status: {
			type: "string",
			enum: Object.keys(gt),
			description: "Defaults to active. With criteria, inspect the results of all work, including reads, then mark completed in a separate batch. Only reply delivery may accompany completion. Reopen as active before further changes. Use waiting for a user decision or blocked for an obstacle you cannot resolve; only a written reply can follow either."
		},
		reason: Fe("Required only for waiting or blocked. State the decision needed or the obstacle.")
	};
	[
		"Show the full plan in the user’s language. The first saved goal and ordered criterion titles stay fixed for this turn.",
		"With criteria, report progress here while the final answer is held for review. Without criteria, finish with a normal reply.",
		"Returns {ok:true} after saving. On failure, ok:false, error and message leave the previous plan in place."
	].join(`
`);
	const pt = (e) => e?.status === "waiting" || e?.status === "blocked";
	function De(e, r) {
		return typeof e == "string" && e.trim() && e.length <= r.maxLength && !/[\r\n\u2028\u2029]/u.test(e);
	}
	function ur(e, r) {
		if (!e || !De(e.goal, ae.goal) || !be(e.steps) || !e.steps.length || e.steps.filter((i) => i.status === "in_progress").length > 1) return "Supply a one-line goal and the full list of steps with at most one in progress.";
		const { criteria: t = [], status: n = "active" } = e;
		if (!Array.isArray(t) || t.length > ae.criteria.maxItems || !t.every((i) => De(i?.title, ae.criteria.items.properties.title) && typeof i.met == "boolean" && Object.keys(i).length === 2) || new Set(t.map((i) => i.title.trim())).size !== t.length) return "Give each criterion a distinct one-line title and a boolean met value.";
		if (!ae.status.enum.includes(n) || (pt(e) ? !De(e.reason, ae.reason) : e.reason !== void 0)) return "Include a one-line reason only for waiting or blocked goals.";
		if (r && (r.goal !== e.goal || (r.criteria?.length ?? 0) !== t.length || t.some((i, o) => i.title !== r.criteria[o].title))) return "Repeat the original goal and criterion titles in order. Update met and the steps.";
		if (n === "completed" && t.some((i) => !i.met)) return "Verify every criterion before marking completed.";
	}
	const vr = "littlewhitebox-assistant-backup", gr = 1, ye = "assistant.json", se = "manifest.json", pr = (e) => `images/${e}`, G = (e) => e !== null && typeof e == "object" && !Array.isArray(e), We = (e) => Array.isArray(e) && e.every((r) => typeof r == "string");
	function U(e) {
		if (!e) throw new Error(pe.invalid);
	}
	var yr = class extends Error {};
	function me(e) {
		if (e > 268435456) throw new yr(pe.tooLarge);
	}
	function mr(e) {
		try {
			return JSON.parse(tr(e));
		} catch {
			throw new Error(pe.invalid);
		}
	}
	function dr(e) {
		U(G(e) && Array.isArray(e.messages) && Array.isArray(e.plans) && Array.isArray(e.compactions) && e.compactions.every(G) && We(e.archivedSkillIds) && Array.isArray(e.localSources) && We(e.deletedCardFiles));
		for (const n of e.messages) U(G(n) && [
			"user",
			"assistant",
			"tool",
			"notice"
		].includes(n.role) && typeof n.content == "string" && !n.streaming && !n.approvalRequest && !("sessionId" in n) && !("order" in n) && (n.compactionEpoch === void 0 || Number.isSafeInteger(n.compactionEpoch) && n.compactionEpoch >= 0 && n.compactionEpoch <= e.compactions.length) && (n.toolCalls === void 0 || Array.isArray(n.toolCalls) && n.toolCalls.every((i) => G(i) && typeof i.id == "string" && typeof i.name == "string" && typeof i.arguments == "string")) && (n.thoughts === void 0 || Array.isArray(n.thoughts) && n.thoughts.every((i) => G(i) && typeof i.text == "string")) && (n.attachments === void 0 || Array.isArray(n.attachments) && n.attachments.every((i) => G(i) && i.kind === "image" && typeof i.name == "string")));
		for (const n of e.compactions) {
			if (n.plan !== void 0) {
				const i = n.plan;
				U(G(i) && be(i.steps) && i.steps.length > 0 && (i.goal === void 0 || !ur(i)) && (i.throughUser === void 0 || i.throughUser === !0) && (i.inHistory === void 0 || i.inHistory === !0));
			}
			if (n.turnStart?.planSteps !== void 0 && U(be(n.turnStart.planSteps)), n.turnStart?.plan !== void 0) {
				const i = n.turnStart.plan;
				U(G(i) && (i.goal === void 0 ? be(i.steps) : !ur(i)));
			}
		}
		const r = /* @__PURE__ */ new Set();
		for (const n of e.plans) U(G(n) && typeof n.id == "string" && n.id && !r.has(n.id) && !("sessionId" in n) && typeof n.title == "string" && typeof n.status == "string"), r.add(n.id);
		const t = /* @__PURE__ */ new Map();
		for (const n of e.localSources) {
			U(G(n) && typeof n.sourceId == "string" && n.sourceId && typeof n.rootPath == "string" && Array.isArray(n.files) && We(n.directories));
			for (const i of n.files) {
				const o = G(i) && Ne(i);
				if (U(o && o.path === i.path && (i.kind === "image" || typeof i.content == "string")), i.kind !== "image") continue;
				const u = t.get(i.blobId);
				U(!u || u.mimeType === i.mimeType && u.sizeBytes === i.sizeBytes), t.set(i.blobId, i);
			}
		}
		return U(ct(e.localSources).ok && e.deletedCardFiles.every((n) => n.startsWith("local/cards/") && !n.includes(".."))), [...ut(e.localSources).values()];
	}
	async function yt({ data: e, blobs: r }) {
		const t = dr(e);
		U(t.length === r.length);
		const n = ke(JSON.stringify(e)), i = { [ye]: n }, o = { [ye]: Le(n) };
		let u = n.length;
		for (const [y, g] of r.entries()) U(g instanceof Blob && g.size === t[y].sizeBytes && g.type === t[y].mimeType), u += g.size;
		me(u);
		for (const [y, g] of r.entries()) {
			const a = new Uint8Array(await g.arrayBuffer()), h = pr(y);
			o[h] = Le(a), i[h] = [a, { level: 0 }];
		}
		i[se] = ke(JSON.stringify({
			format: vr,
			version: gr,
			hashes: o
		})), me(u + i[se].length);
		const f = Nr(i, { level: 1 });
		return me(f.length), f;
	}
	function mt(e) {
		me(e.byteLength);
		let r, t = 0;
		const n = /* @__PURE__ */ new Set();
		try {
			r = Ur(e, { filter(f) {
				return U(!n.has(f.name) && (f.name === se || f.name === ye || /^images\/\d+$/.test(f.name))), n.add(f.name), t += f.originalSize, me(t), !0;
			} });
		} catch (f) {
			throw f instanceof yr ? f : new Error(pe.invalid, { cause: f });
		}
		U(r[se] && r[ye]);
		const i = mr(r[se]);
		if (U(i?.format === vr), i.version !== gr) throw new Error(pe.version);
		U(G(i.hashes) && n.size === Object.keys(i.hashes).length + 1);
		for (const f of n) f !== se && U(Le(r[f]) === i.hashes[f]);
		const o = mr(r[ye]), u = dr(o);
		return U(n.size === u.length + 2), {
			data: o,
			blobs: u.map((f, y) => {
				const g = r[pr(y)];
				return U(g && g.byteLength === f.sizeBytes), new Blob([g], { type: f.mimeType });
			})
		};
	}
	self.onmessage = async ({ data: { operation: e, value: r } }) => {
		try {
			if (e === "encode") {
				const t = await yt(r);
				self.postMessage({ value: t }, [t.buffer]);
			} else self.postMessage({ value: mt(r) });
		} catch (t) {
			self.postMessage({ error: String(t?.message || t) });
		}
	};
})();
