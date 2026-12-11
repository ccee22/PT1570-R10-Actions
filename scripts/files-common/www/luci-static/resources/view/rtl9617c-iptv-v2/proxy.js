'use strict';
'require view';
'require dom';
'require poll';
'require ui';
'require rtl9617c-iptv-v2.common as iptv';

var BACKENDS = [
	{
		id: 'rtl9617c_msd',
		title: 'rtl9617c-iptv-msd',
		badge: _('内置 · 推荐'),
		desc: _('零依赖 C11 流中心，支持中国电信/联通 FCC 快速换台、RTSP 回放、188 字节 TS 对齐预缓存和双 VLAN 隔离。')
	},
	{
		id: 'rtp2httpd',
		title: 'rtp2httpd',
		badge: _('全功能'),
		desc: _('高效 C 语言代理，支持 FCC 快速换台、RTSP 时移、MSG_ZEROCOPY 发送、M3U 自动改写，内置 Web /player 和 /status。')
	},
	{
		id: 'msd_lite',
		title: 'msd_lite',
		badge: _('轻量'),
		desc: _('超轻量多流 UDP 转 HTTP 守护进程（/udp/<组>:<端口>），针对极小内存占用优化。')
	},
	{
		id: 'udpxy',
		title: 'udpxy',
		badge: _('经典'),
		desc: _('经典 OpenWrt UDP/RTP 转 HTTP 中继（/rtp/ 和 /udp/），兼容旧版播放列表和播放器。')
	}
];

function msdModePill(mode) {
	if (mode === 'fcc_burst')
		return E('span', { 'class': 'ri-pill is-info' }, _('FCC 快速突发'));
	if (mode === 'fcc_sync')
		return E('span', { 'class': 'ri-pill is-accent' }, _('FCC 同步中'));
	return E('span', { 'class': 'ri-pill is-good' }, _('组播'));
}

return view.extend({
	handleSave: null,
	handleSaveApply: null,
	handleReset: null,

	load: function() {
		iptv.ensureCss();
		return iptv.callStatus();
	},

	render: function(initialStatus) {
		var state = initialStatus || {};
		var cfg = state.config || {};
		var form = Object.assign({}, cfg.http_proxy || {});
		if (['rtl9617c_msd', 'rtp2httpd', 'msd_lite', 'udpxy'].indexOf(form.backend) < 0)
			form.backend = 'rtl9617c_msd';
		var busy = false;

		var genState = {
			proto: 'rtp',
			group_ip: '239.45.3.209',
			group_port: '5140',
			fcc_srv: form.default_fcc || ''
		};
		var newCh = { name: '', category: 'IPTV', proto: 'rtp', group_ip: '', group_port: '' };

		var topHost = E('div');
		var liveHost = E('div');
		var formHost = E('div');
		var genHost = E('div');
		var chHost = E('div');

		function lanIp() {
			return (state.config && state.config.env && state.config.env.lan_ip) || window.location.hostname || '192.168.1.1';
		}

		function renderTop() {
			var mode = (state.config && state.config.uplink && state.config.uplink.mode) || 'off';
			var bk = state.backends || {};
			var px = form;
			var msd = state.msd_status || null;
			var nodes = [];

			if (mode !== 'l3_fusion') {
				nodes.push(E('div', { 'class': 'ri-banner is-warn' }, [
					E('div', { 'class': 'ri-banner-body' }, [
						E('div', { 'class': 'ri-banner-title' }, _('需要 L3 融合上行')),
						E('div', {}, _('HTTP/TCP 单播代理需要在“概览与拓扑”标签页选择“一体化 L3 融合”模式，使路由器具有 L3 IPTV 上行接口。'))
					])
				]));
			}

			var msdRunning = bk.rtl9617c_msd && bk.rtl9617c_msd.running;
			var r2hRunning = bk.rtp2httpd && bk.rtp2httpd.running;
			var host = lanIp();
			var port = Number(px.port) || 5140;
			var isMsd = (px.backend === 'rtl9617c_msd');
			var tokParam = px.r2h_token ? ((isMsd ? '?token=' : '?r2h-token=') + encodeURIComponent(px.r2h_token)) : '';
			var playerUrl = 'http://' + host + ':' + port + (px.player_page_path || '/player') + tokParam;
			var statusUrl = 'http://' + host + ':' + port + (isMsd ? '/status' : (px.status_page_path || '/status')) + tokParam;
			var jsonUrl = 'http://' + host + ':' + port + '/status.json' + tokParam;

			var quickBtns = isMsd
				? [
					E('a', { 'class': 'ri-btn ri-btn-sm ri-btn-primary', 'href': statusUrl, 'target': '_blank', 'rel': 'noopener' }, _('MSD 状态页')),
					E('a', { 'class': 'ri-btn ri-btn-sm ri-btn-ghost', 'href': jsonUrl, 'target': '_blank', 'rel': 'noopener' }, 'JSON API')
				]
				: [
					E('a', { 'class': 'ri-btn ri-btn-sm ri-btn-primary', 'href': playerUrl, 'target': '_blank', 'rel': 'noopener' }, _('打开 Web 播放器')),
					E('a', { 'class': 'ri-btn ri-btn-sm ri-btn-ghost', 'href': statusUrl, 'target': '_blank', 'rel': 'noopener' }, _('代理状态'))
				];

			nodes.push(E('div', { 'class': 'ri-kpi-grid' }, [
				E('div', { 'class': 'ri-kpi ' + (msdRunning ? 'is-good' : '') }, [
					E('div', { 'class': 'ri-kpi-head' }, [
						E('span', { 'class': 'ri-kpi-label' }, 'rtl9617c-iptv-msd'),
						E('span', { 'class': 'ri-pill ' + (msdRunning ? 'is-good' : (bk.rtl9617c_msd && bk.rtl9617c_msd.installed ? 'is-accent' : 'is-warn')) },
							msdRunning ? _('运行中') : (bk.rtl9617c_msd && bk.rtl9617c_msd.installed ? _('内置') : _('未安装')))
					]),
					E('div', { 'class': 'ri-kpi-value' }, msdRunning && msd ? iptv.fmtMbps(msd.total_kbps || 0) : (host + ':' + port)),
					E('div', { 'class': 'ri-kpi-sub' }, msdRunning && msd
						? (String(msd.active_channels || 0) + ' ' + _('频道') + ' · ' + String(msd.active_clients || 0) + ' ' + _('客户端') + ' · ' + iptv.fmtDuration(msd.uptime || 0))
						: _('内置 C11 中心 · FCC + RTSP + TS 预缓存'))
				]),
				E('div', { 'class': 'ri-kpi ' + (r2hRunning ? 'is-good' : '') }, [
					E('div', { 'class': 'ri-kpi-head' }, [
						E('span', { 'class': 'ri-kpi-label' }, 'rtp2httpd'),
						E('span', { 'class': 'ri-pill ' + (r2hRunning ? 'is-good' : (bk.rtp2httpd && bk.rtp2httpd.installed ? 'is-accent' : '')) },
							r2hRunning ? _('运行中') : (bk.rtp2httpd && bk.rtp2httpd.installed ? _('已安装') : _('未安装')))
					]),
					E('div', { 'class': 'ri-kpi-value' }, '/rtp/<group>:<port>'),
					E('div', { 'class': 'ri-kpi-sub' }, _('支持 FCC、RTSP、零拷贝、Web /player'))
				]),
				E('div', { 'class': 'ri-kpi ' + ((bk.msd_lite && bk.msd_lite.running) || (bk.udpxy && bk.udpxy.running) ? 'is-good' : '') }, [
					E('div', { 'class': 'ri-kpi-head' }, [
						E('span', { 'class': 'ri-kpi-label' }, 'msd_lite / udpxy'),
						E('span', { 'class': 'ri-pill ' + (((bk.msd_lite && bk.msd_lite.running) || (bk.udpxy && bk.udpxy.running)) ? 'is-good' : '') },
							(bk.msd_lite && bk.msd_lite.running) ? 'msd_lite' : ((bk.udpxy && bk.udpxy.running) ? 'udpxy' : _('待机')))
					]),
					E('div', { 'class': 'ri-kpi-value' }, '/udp/ · /rtp/'),
					E('div', { 'class': 'ri-kpi-sub' }, _('可选第三方轻量中继'))
				]),
				E('div', { 'class': 'ri-kpi is-info' }, [
					E('div', { 'class': 'ri-kpi-head' }, [
						E('span', { 'class': 'ri-kpi-label' }, _('快捷 Web 工具')),
						E('span', { 'class': 'ri-pill is-info' }, isMsd ? 'MSD' : (px.backend || 'Proxy'))
					]),
					E('div', { 'class': 'ri-actions', 'style': 'margin-top:6px' }, quickBtns),
					E('div', { 'class': 'ri-kpi-sub' }, isMsd ? _('查看实时 FCC 突发和活动 LAN 客户端') : _('在任意 LAN 浏览器中直接播放频道'))
				])
			]));

			dom.content(topHost, nodes);
		}

		function renderMsdLive() {
			var bk = state.backends || {};
			var msd = state.msd_status || null;
			var msdRunning = bk.rtl9617c_msd && bk.rtl9617c_msd.running;

			if (form.backend !== 'rtl9617c_msd' && !msdRunning) {
				dom.content(liveHost, []);
				return;
			}

			var chs = (msd && Array.isArray(msd.channels)) ? msd.channels : [];
			var clis = (msd && Array.isArray(msd.clients)) ? msd.clients : [];

			var chRows = chs.length ? chs.map(function(ch) {
				return E('tr', {}, [
					E('td', { 'class': 'ri-mono' }, ch.group || '-'),
					E('td', {}, msdModePill(ch.mode)),
					E('td', { 'class': 'ri-mono' }, String(ch.clients || 0)),
					E('td', { 'class': 'ri-mono' }, iptv.fmtMbps(ch.kbps || 0)),
					E('td', { 'class': 'ri-mono' }, iptv.fmtBytes(ch.bytes || 0))
				]);
			}) : [ E('tr', {}, [ E('td', { 'colspan': '5', 'class': 'ri-empty' }, msdRunning ? _('当前无活动频道推流。在任意播放器中打开流 URL 即可查看 FCC 和码率遥测。') : _('rtl9617c-iptv-msd 未运行。请启用代理并点击下方“保存并应用代理”。')) ]) ];

			var cliRows = clis.length ? clis.map(function(c) {
				return E('tr', {}, [
					E('td', { 'class': 'ri-mono' }, c.ip || '-'),
					E('td', { 'class': 'ri-mono' }, c.stream || '-'),
					E('td', {}, c.type === 'rtsp'
						? E('span', { 'class': 'ri-pill is-accent' }, 'RTSP')
						: E('span', { 'class': 'ri-pill is-good' }, 'MCAST/FCC')),
					E('td', { 'class': 'ri-mono' }, iptv.fmtDuration(c.uptime || 0)),
					E('td', { 'class': 'ri-mono' }, iptv.fmtBytes(c.bytes || 0))
				]);
			}) : [ E('tr', {}, [ E('td', { 'colspan': '5', 'class': 'ri-empty' }, _('无已连接的 HTTP 流客户端。')) ]) ];

			var kvBar = msd ? E('div', { 'class': 'ri-kv-grid' }, [
				E('div', { 'class': 'ri-kv' }, [
					E('div', { 'class': 'ri-kv-label' }, _('组播 / IGMP / FCC 接口')),
					E('div', { 'class': 'ri-kv-val' }, (msd.mcast_iface || 'any') + ' / ' + (msd.igmp_iface || 'any') + ' / ' + (msd.ucast_iface || 'any'))
				]),
				E('div', { 'class': 'ri-kv' }, [
					E('div', { 'class': 'ri-kv-label' }, _('环形缓冲 / TS 预缓存')),
					E('div', { 'class': 'ri-kv-val' }, String(msd.ring_kb || 0) + ' KiB / ' + String(msd.precache_kb || 0) + ' KiB')
				]),
				E('div', { 'class': 'ri-kv' }, [
					E('div', { 'class': 'ri-kv-label' }, _('总吞吐量')),
					E('div', { 'class': 'ri-kv-val' }, iptv.fmtMbps(msd.total_kbps || 0))
				]),
				E('div', { 'class': 'ri-kv' }, [
					E('div', { 'class': 'ri-kv-label' }, _('守护进程 PID / 运行时间')),
					E('div', { 'class': 'ri-kv-val' }, 'PID ' + (msd.pid || '-') + ' · ' + iptv.fmtDuration(msd.uptime || 0))
				])
			]) : E('div');

			dom.content(liveHost, [
				E('div', { 'class': 'ri-card' }, [
					E('div', { 'class': 'ri-card-head' }, [
						E('div', {}, [
							E('h3', { 'class': 'ri-card-title' }, _('实时 MSD 流中心与 FCC 快速换台遥测')),
							E('p', { 'class': 'ri-card-desc' }, _('实时查看由 rtl9617c-iptv-msd 提供服务的活动组播/FCC 频道中心、码率和已连接 LAN 观看端。'))
						]),
						E('span', { 'class': 'ri-pill ' + (msdRunning ? 'is-good' : 'is-warn') },
							msdRunning ? (_('实时') + ' · ' + chs.length + ' ' + _('频道') + ' / ' + clis.length + ' ' + _('客户端')) : _('已停止'))
					]),
					kvBar,
					E('div', { 'class': 'ri-table-wrap', 'style': 'margin-bottom:14px' }, [
						E('table', { 'class': 'ri-table' }, [
							E('thead', {}, [
								E('tr', {}, [
									E('th', {}, _('频道组')),
									E('th', {}, _('FCC / 分发状态')),
									E('th', {}, _('客户端数')),
									E('th', {}, _('码率')),
									E('th', {}, _('已传输'))
								])
							]),
							E('tbody', {}, chRows)
						])
					]),
					E('div', { 'class': 'ri-table-wrap' }, [
						E('table', { 'class': 'ri-table' }, [
							E('thead', {}, [
								E('tr', {}, [
									E('th', {}, _('客户端 IP')),
									E('th', {}, _('流目标')),
									E('th', {}, _('类型')),
									E('th', {}, _('运行时间')),
									E('th', {}, _('已传输'))
								])
							]),
							E('tbody', {}, cliRows)
						])
					])
				])
			]);
		}

		function renderGen() {
			var effFcc = genState.fcc_srv.trim();
			var url = iptv.buildProxyUrl(lanIp(), form.port, genState.proto, genState.group_ip, genState.group_port, form.backend, form.r2h_token, effFcc);
			var fccAlias = (form.backend === 'rtl9617c_msd' && effFcc)
				? ('http://' + lanIp() + ':' + (Number(form.port) || 5140) + '/fcc/' + effFcc + '/' + genState.group_ip + ':' + genState.group_port +
				   (form.r2h_token ? ('?token=' + encodeURIComponent(form.r2h_token)) : ''))
				: '';

			var boxes = [
				E('div', { 'class': 'ri-url-box' }, [
					E('span', {}, url),
					E('button', {
						'type': 'button',
						'class': 'ri-btn ri-btn-sm ri-btn-primary',
						'click': function() { iptv.copyText(url, _('流 URL 已复制到剪贴板')); }
					}, _('复制 URL'))
				])
			];
			if (fccAlias) {
				boxes.push(E('div', { 'class': 'ri-url-box', 'style': 'margin-top:8px' }, [
					E('span', {}, _('FCC 路径别名') + ': ' + fccAlias),
					E('button', {
						'type': 'button',
						'class': 'ri-btn ri-btn-sm ri-btn-ghost',
						'click': function() { iptv.copyText(fccAlias, _('FCC 流 URL 已复制到剪贴板')); }
					}, _('复制别名'))
				]));
			}

			dom.content(genHost, [
				E('div', { 'class': 'ri-card' }, [
					E('div', { 'class': 'ri-card-head' }, [
						E('div', {}, [
							E('h3', { 'class': 'ri-card-title' }, _('即时单播 URL 生成器')),
							E('p', { 'class': 'ri-card-desc' }, _('将任意运营商组播地址（rtp:// 或 udp://）转换为 LAN HTTP 单播流 URL，可选用电信/联通 FCC 快速换台服务器。'))
						])
					]),
					E('div', { 'class': 'ri-form-grid' }, [
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('源协议')),
							E('select', {
								'change': function(ev) { genState.proto = ev.target.value; renderGen(); }
							}, [
								E('option', { 'value': 'rtp', 'selected': genState.proto === 'rtp' ? 'selected' : null }, 'RTP (rtp://)'),
								E('option', { 'value': 'udp', 'selected': genState.proto === 'udp' ? 'selected' : null }, 'UDP (udp://)')
							])
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('组播组 IP')),
							E('input', {
								'type': 'text',
								'value': genState.group_ip,
								'placeholder': '239.45.3.209',
								'input': function(ev) { genState.group_ip = ev.target.value.trim(); renderGen(); }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('组播 UDP 端口')),
							E('input', {
								'type': 'number', 'min': '1', 'max': '65535',
								'value': genState.group_port,
								'placeholder': '5140',
								'input': function(ev) { genState.group_port = ev.target.value.trim(); renderGen(); }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('FCC 服务器 IP:端口（可选）')),
							E('input', {
								'type': 'text',
								'value': genState.fcc_srv,
								'placeholder': '10.1.2.3:8027',
								'input': function(ev) { genState.fcc_srv = ev.target.value.trim(); renderGen(); }
							})
						])
					])
				].concat(boxes))
			]);
		}

		function renderForm() {
			var bk = state.backends || {};
			var cards = BACKENDS.map(function(b) {
				var info = bk[b.id] || {};
				var sel = form.backend === b.id;
				return E('button', {
					'type': 'button',
					'class': 'ri-mode-card' + (sel ? ' is-selected' : ''),
					'click': function() {
						form.backend = b.id;
						renderTop();
						renderMsdLive();
						renderForm();
						renderGen();
						renderChannels();
					}
				}, [
					E('div', { 'class': 'ri-mode-head' }, [
						E('span', { 'class': 'ri-mode-title' }, b.title),
						E('span', { 'class': 'ri-pill ' + (info.running ? 'is-good' : (info.installed ? 'is-accent' : 'is-warn')) },
							info.running ? _('运行中') : (info.installed ? b.badge : _('未安装')))
					]),
					E('span', { 'class': 'ri-mode-desc' }, b.desc)
				]);
			});

			var extraFields = [];
			if (form.backend === 'rtl9617c_msd') {
				extraFields = [
					E('div', { 'class': 'ri-check-row' }, [
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': form.fcc_enabled ? 'checked' : null,
								'change': function(ev) { form.fcc_enabled = ev.target.checked; renderForm(); }
							}),
							E('span', {}, _('FCC 快速换台（自动开放 UDP 32000-52063）'))
						]),
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': form.rtsp_enabled ? 'checked' : null,
								'change': function(ev) { form.rtsp_enabled = ev.target.checked; }
							}),
							E('span', {}, _('RTSP 时移/回放（/rtsp/...）'))
						]),
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': form.drop_slow_clients !== false ? 'checked' : null,
								'change': function(ev) { form.drop_slow_clients = ev.target.checked; }
							}),
							E('span', {}, _('丢弃停滞/缓慢客户端'))
						])
					]),
					E('div', { 'class': 'ri-form-grid' }, [
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('缓冲与预缓存配置')),
							E('select', {
								'change': function(ev) {
									form.profile = ev.target.value;
									if (form.profile === '4k_stable') {
										form.ring_buffer_kb = 4096;
										form.precache_kb = 512;
									} else if (form.profile === 'fast_zap') {
										form.ring_buffer_kb = 2048;
										form.precache_kb = 128;
									}
									renderForm();
								}
							}, [
								E('option', { 'value': '4k_stable', 'selected': form.profile === '4k_stable' ? 'selected' : null }, _('4K 稳定（4 MiB 环形缓冲 / 512 KiB 预缓存）')),
								E('option', { 'value': 'fast_zap', 'selected': form.profile === 'fast_zap' ? 'selected' : null }, _('快速换台（2 MiB 环形缓冲 / 128 KiB 预缓存）')),
								E('option', { 'value': 'custom', 'selected': form.profile === 'custom' ? 'selected' : null }, _('自定义环形缓冲与预缓存'))
							])
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('环形缓冲大小（KiB）')),
							E('input', {
								'type': 'number', 'min': '256', 'max': '32768',
								'value': String(form.ring_buffer_kb || 4096),
								'input': function(ev) {
									form.ring_buffer_kb = Number(ev.target.value) || 4096;
									form.profile = 'custom';
								}
							}),
							E('span', { 'class': 'ri-help' }, _('每频道共享环形缓冲（自动取整为 2 的幂）。'))
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('TS 对齐预缓存突发（KiB）')),
							E('input', {
								'type': 'number', 'min': '0', 'max': '8192',
								'value': String(form.precache_kb != null ? form.precache_kb : 512),
								'input': function(ev) {
									form.precache_kb = Number(ev.target.value) || 0;
									form.profile = 'custom';
								}
							}),
							E('span', { 'class': 'ri-help' }, _('向新客户端发送初始 188 字节 MPEG-TS 0x47 对齐突发数据。'))
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('默认 FCC 服务器（IP:端口）')),
							E('input', {
								'type': 'text',
								'value': form.default_fcc || '',
								'placeholder': '10.1.2.3:8027',
								'input': function(ev) {
									form.default_fcc = ev.target.value.trim();
									genState.fcc_srv = form.default_fcc;
									renderGen();
									renderChannels();
								}
							}),
							E('span', { 'class': 'ri-help' }, _('当客户端 URL 省略 ?fcc= 时使用；若不可达则在 450ms 内回退到组播。'))
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('FCC 握手超时（毫秒）')),
							E('input', {
								'type': 'number', 'min': '500', 'max': '15000',
								'value': String(form.fcc_timeout_ms || 4000),
								'input': function(ev) { form.fcc_timeout_ms = Number(ev.target.value) || 4000; }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('组播重新加入间隔（秒）')),
							E('input', {
								'type': 'number', 'min': '0', 'max': '86400',
								'value': String(form.mcast_rejoin_interval != null ? form.mcast_rejoin_interval : 30),
								'input': function(ev) { form.mcast_rejoin_interval = Number(ev.target.value) || 0; }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('强制上行 IGMP 版本')),
							E('select', {
								'change': function(ev) { form.igmp_version = Number(ev.target.value) || 0; }
							}, [
								E('option', { 'value': '0', 'selected': (!form.igmp_version || Number(form.igmp_version) === 0) ? 'selected' : null }, _('自动（内核默认）')),
								E('option', { 'value': '2', 'selected': Number(form.igmp_version) === 2 ? 'selected' : null }, _('强制 IGMPv2（电信/联通推荐）')),
								E('option', { 'value': '3', 'selected': Number(form.igmp_version) === 3 ? 'selected' : null }, _('强制 IGMPv3'))
							])
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('CPU 核心亲和性掩码')),
							E('select', {
								'change': function(ev) { form.bind_cpu = Number(ev.target.value) || 0; }
							}, [
								E('option', { 'value': '0', 'selected': (!form.bind_cpu || Number(form.bind_cpu) === 0) ? 'selected' : null }, _('自动（系统调度器）')),
								E('option', { 'value': '1', 'selected': Number(form.bind_cpu) === 1 ? 'selected' : null }, 'CPU 0 (0x1)'),
								E('option', { 'value': '2', 'selected': Number(form.bind_cpu) === 2 ? 'selected' : null }, 'CPU 1 (0x2)'),
								E('option', { 'value': '4', 'selected': Number(form.bind_cpu) === 4 ? 'selected' : null }, 'CPU 2 (0x4)'),
								E('option', { 'value': '8', 'selected': Number(form.bind_cpu) === 8 ? 'selected' : null }, 'CPU 3 (0x8)'),
								E('option', { 'value': '12', 'selected': Number(form.bind_cpu) === 12 ? 'selected' : null }, 'CPU 2 + CPU 3 (0xc)')
							])
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('RTSP User-Agent')),
							E('input', {
								'type': 'text',
								'value': form.rtsp_user_agent || 'Lavf/60.16.100',
								'placeholder': 'Lavf/60.16.100',
								'input': function(ev) { form.rtsp_user_agent = ev.target.value; }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('可选访问令牌（?token=...）')),
							E('input', {
								'type': 'text',
								'value': form.r2h_token || '',
								'placeholder': _('留空表示开放 LAN 访问'),
								'input': function(ev) { form.r2h_token = ev.target.value; renderGen(); renderChannels(); }
							})
						])
					])
				];
			} else if (form.backend === 'rtp2httpd') {
				extraFields = [
					E('div', { 'class': 'ri-check-row' }, [
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': form.fcc_enabled ? 'checked' : null,
								'change': function(ev) { form.fcc_enabled = ev.target.checked; renderForm(); }
							}),
							E('span', {}, _('FCC 快速换台（自动添加 fw4 UDP 规则）'))
						]),
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': form.zerocopy_on_send ? 'checked' : null,
								'change': function(ev) { form.zerocopy_on_send = ev.target.checked; }
							}),
							E('span', {}, _('MSG_ZEROCOPY 发送'))
						]),
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': form.rtsp_enabled ? 'checked' : null,
								'change': function(ev) { form.rtsp_enabled = ev.target.checked; renderForm(); }
							}),
							E('span', {}, _('RTSP 时移/回放'))
						]),
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': form.use_relative_path_in_m3u ? 'checked' : null,
								'change': function(ev) { form.use_relative_path_in_m3u = ev.target.checked; }
							}),
							E('span', {}, _('改写后 M3U 中的相对 URL'))
						])
					]),
					E('div', { 'class': 'ri-form-grid' }, [
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('工作进程数（1-8）')),
							E('input', {
								'type': 'number', 'min': '1', 'max': '8',
								'value': String(form.workers || 2),
								'input': function(ev) { form.workers = Number(ev.target.value) || 2; }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('FCC UDP 端口范围')),
							E('input', {
								'type': 'text',
								'value': form.fcc_listen_port_range || '40000-40100',
								'placeholder': '40000-40100',
								'input': function(ev) { form.fcc_listen_port_range = ev.target.value; }
							}),
							E('span', { 'class': 'ri-help' }, _('已在 fw4 中自动开放来自 iptv 区域的入站。'))
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('UDP 接收缓冲（字节）')),
							E('input', {
								'type': 'number', 'min': '65536', 'max': '16777216',
								'value': String(form.udp_rcvbuf_size || 1048576),
								'input': function(ev) { form.udp_rcvbuf_size = Number(ev.target.value) || 1048576; }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('组播重新加入间隔（秒）')),
							E('input', {
								'type': 'number', 'min': '0', 'max': '86400',
								'value': String(form.mcast_rejoin_interval != null ? form.mcast_rejoin_interval : 30),
								'input': function(ev) { form.mcast_rejoin_interval = Number(ev.target.value) || 0; }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('可选访问令牌（r2h-token）')),
							E('input', {
								'type': 'text',
								'value': form.r2h_token || '',
								'placeholder': _('留空表示开放 LAN 访问'),
								'input': function(ev) { form.r2h_token = ev.target.value; renderGen(); renderChannels(); }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('外部 M3U 播放列表 URL')),
							E('input', {
								'type': 'text',
								'value': form.external_m3u || '',
								'placeholder': 'http://... or file:///etc/iptv.m3u',
								'input': function(ev) { form.external_m3u = ev.target.value; }
							}),
							E('span', { 'class': 'ri-help' }, _('rtp2httpd 会抓取、自动改写此播放列表，并提供给 /player 和 /playlist.m3u。'))
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Web 播放器路径')),
							E('input', {
								'type': 'text',
								'value': form.player_page_path || '/player',
								'input': function(ev) { form.player_page_path = ev.target.value; }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('状态面板路径')),
							E('input', {
								'type': 'text',
								'value': form.status_page_path || '/status',
								'input': function(ev) { form.status_page_path = ev.target.value; }
							})
						])
					])
				];
			}

			var saveBtn = E('button', {
				'type': 'button',
				'class': 'ri-btn ri-btn-primary',
				'disabled': busy ? 'disabled' : null,
				'click': function() {
					busy = true;
					renderForm();
					iptv.callSaveProxy(form).then(function(res) {
						busy = false;
						if (res && res.ok) {
							ui.addNotification(null, E('p', _('HTTP 单播代理配置已保存并应用。')), 'info');
							if (res.warnings && res.warnings.length) {
								res.warnings.forEach(function(w) { ui.addNotification(null, E('p', w), 'warning'); });
							}
							return iptv.callStatus().then(function(st) {
								state = st;
								Object.assign(form, (st.config && st.config.http_proxy) || {});
								genState.fcc_srv = form.default_fcc || '';
								renderTop();
								renderMsdLive();
								renderForm();
								renderGen();
								renderChannels();
							});
						} else {
							ui.addNotification(null, E('p', (res && res.error) || _('保存代理设置失败。')), 'danger');
							renderForm();
						}
					}, function(err) {
						busy = false;
						ui.addNotification(null, E('p', String(err && err.message || err)), 'danger');
						renderForm();
					});
				}
			}, busy ? _('保存中...') : _('保存并应用代理'));

			dom.content(formHost, [
				E('div', { 'class': 'ri-card' }, [
					E('div', { 'class': 'ri-card-head' }, [
						E('div', {}, [
							E('h3', { 'class': 'ri-card-title' }, _('HTTP/TCP 单播代理引擎')),
							E('p', { 'class': 'ri-card-desc' }, _('将运营商组播 RTP/UDP 流转换为稳定的 HTTP 单播流，非常适合 Wi-Fi、智能电视、手机和 Apple TV。'))
						])
					]),
					E('div', { 'class': 'ri-mode-grid' }, cards),
					E('div', { 'class': 'ri-check-row' }, [
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': form.enabled ? 'checked' : null,
								'change': function(ev) { form.enabled = ev.target.checked; }
							}),
							E('span', {}, _('启用 HTTP/TCP 单播代理'))
						]),
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': form.bind_lan_only ? 'checked' : null,
								'change': function(ev) { form.bind_lan_only = ev.target.checked; }
							}),
							E('span', {}, _('仅绑定 LAN 接口（推荐的安全防护）'))
						])
					]),
					E('div', { 'class': 'ri-form-grid' }, [
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('HTTP 监听端口')),
							E('input', {
								'type': 'number', 'min': '1', 'max': '65535',
								'value': String(form.port || 5140),
								'input': function(ev) { form.port = Number(ev.target.value) || 5140; renderGen(); renderChannels(); }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('最大并发客户端数')),
							E('input', {
								'type': 'number', 'min': '1', 'max': '128',
								'value': String(form.maxclients || 32),
								'input': function(ev) { form.maxclients = Number(ev.target.value) || 32; }
							})
						])
					])
				].concat(extraFields).concat([
					E('div', { 'class': 'ri-footer' }, [
						E('span', { 'class': 'ri-help' }, _('上行组播和 FCC 接口会从“概览”的上行 VLAN 自动绑定。')),
						E('div', { 'class': 'ri-actions' }, [ saveBtn ])
					])
				]))
			]);
		}

		function renderChannels() {
			var channels = (state.config && state.config.channels) || [];
			var rows = channels.length ? channels.map(function(ch) {
				var httpUrl = iptv.buildProxyUrl(lanIp(), form.port, ch.proto, ch.group_ip, ch.group_port, form.backend, form.r2h_token, form.default_fcc);
				return E('tr', {}, [
					E('td', {}, E('strong', {}, ch.name)),
					E('td', {}, ch.category || 'IPTV'),
					E('td', { 'class': 'ri-mono' }, (ch.proto || 'rtp') + '://' + ch.group_ip + ':' + ch.group_port),
					E('td', { 'class': 'ri-mono' }, httpUrl),
					E('td', {}, E('div', { 'class': 'ri-actions' }, [
						E('button', {
							'type': 'button',
							'class': 'ri-btn ri-btn-sm ri-btn-ghost',
							'click': function() { iptv.copyText(httpUrl, _('频道 HTTP URL 已复制')); }
						}, _('复制')),
						E('button', {
							'type': 'button',
							'class': 'ri-btn ri-btn-sm ri-btn-danger',
							'click': function() {
								iptv.callDeleteChannel(ch.id).then(function() {
									return iptv.callStatus().then(function(st) { state = st; renderChannels(); });
								});
							}
						}, _('删除'))
					]))
				]);
			}) : [ E('tr', {}, [ E('td', { 'colspan': '5', 'class': 'ri-empty' }, _('尚无已保存频道。请在上方添加频道以导出可直接使用的 .m3u 播放列表。')) ]) ];

			dom.content(chHost, [
				E('div', { 'class': 'ri-card' }, [
					E('div', { 'class': 'ri-card-head' }, [
						E('div', {}, [
							E('h3', { 'class': 'ri-card-title' }, _('已保存频道与 M3U 播放列表导出')),
							E('p', { 'class': 'ri-card-desc' }, _('维护收藏频道，一键导出 HTTP 单播或原始组播 .m3u 播放列表。'))
						]),
						E('div', { 'class': 'ri-actions' }, [
							E('button', {
								'type': 'button',
								'class': 'ri-btn ri-btn-sm ri-btn-primary',
								'click': function() {
									iptv.callExportM3u('http').then(function(r) {
										if (r && r.content)
											iptv.downloadText('rtl9617c-iptv-http.m3u', r.content);
									});
								}
							}, _('导出 HTTP .m3u')),
							E('button', {
								'type': 'button',
								'class': 'ri-btn ri-btn-sm ri-btn-ghost',
								'click': function() {
									iptv.callExportM3u('mcast').then(function(r) {
										if (r && r.content)
											iptv.downloadText('rtl9617c-iptv-multicast.m3u', r.content);
									});
								}
							}, _('导出组播 .m3u'))
						])
					]),
					E('div', { 'class': 'ri-form-grid' }, [
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('频道名称')),
							E('input', {
								'type': 'text',
								'value': newCh.name,
								'placeholder': 'CCTV-1 4K',
								'input': function(ev) { newCh.name = ev.target.value; }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('类别')),
							E('input', {
								'type': 'text',
								'value': newCh.category,
								'placeholder': '4K / HD',
								'input': function(ev) { newCh.category = ev.target.value; }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('协议')),
							E('select', {
								'change': function(ev) { newCh.proto = ev.target.value; }
							}, [
								E('option', { 'value': 'rtp', 'selected': newCh.proto === 'rtp' ? 'selected' : null }, 'RTP'),
								E('option', { 'value': 'udp', 'selected': newCh.proto === 'udp' ? 'selected' : null }, 'UDP')
							])
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('组播组 IP')),
							E('input', {
								'type': 'text',
								'value': newCh.group_ip,
								'placeholder': '239.45.3.209',
								'input': function(ev) { newCh.group_ip = ev.target.value; }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('端口')),
							E('input', {
								'type': 'number', 'min': '1', 'max': '65535',
								'value': newCh.group_port,
								'placeholder': '5140',
								'input': function(ev) { newCh.group_port = ev.target.value; }
							})
						])
					]),
					E('div', { 'class': 'ri-actions', 'style': 'margin-bottom:14px' }, [
						E('button', {
							'type': 'button',
							'class': 'ri-btn ri-btn-sm ri-btn-primary',
							'click': function() {
								iptv.callSaveChannel(newCh).then(function(res) {
									if (res && res.ok) {
										newCh = { name: '', category: newCh.category || 'IPTV', proto: newCh.proto, group_ip: '', group_port: '' };
										ui.addNotification(null, E('p', _('频道已添加。')), 'info');
										return iptv.callStatus().then(function(st) { state = st; renderChannels(); });
									} else {
										ui.addNotification(null, E('p', (res && res.error) || _('无效的频道信息。')), 'danger');
									}
								}, function(err) {
									ui.addNotification(null, E('p', String(err && err.message || err)), 'danger');
								});
							}
						}, _('添加频道'))
					]),
					E('div', { 'class': 'ri-table-wrap' }, [
						E('table', { 'class': 'ri-table' }, [
							E('thead', {}, [
								E('tr', {}, [
									E('th', {}, _('名称')),
									E('th', {}, _('类别')),
									E('th', {}, _('源组播')),
									E('th', {}, _('HTTP 单播 URL')),
									E('th', {}, _('操作'))
								])
							]),
							E('tbody', {}, rows)
						])
					])
				])
			]);
		}

		renderTop();
		renderMsdLive();
		renderForm();
		renderGen();
		renderChannels();

		poll.add(function() {
			return iptv.callStatus().then(function(st) {
				if (st && st.config) {
					state = st;
					renderTop();
					renderMsdLive();
				}
			}).catch(function() {});
		}, 5);

		return E('div', { 'class': 'rtliptv' }, [
			E('div', { 'class': 'ri-header' }, [
				E('div', {}, [
					E('div', { 'class': 'ri-eyebrow' }, 'RTL9617C · IPTV v2 · Scheme A'),
					E('h2', {}, _('HTTP/TCP 单播代理与频道')),
					E('p', { 'class': 'ri-subtitle' }, _('全功能 HTTP 单播分发，适用于 Wi-Fi、智能电视、手机和浏览器，使用内置 rtl9617c-iptv-msd（FCC + RTSP）或 rtp2httpd / msd_lite / udpxy。'))
				])
			]),
			topHost,
			liveHost,
			formHost,
			genHost,
			chHost
		]);
	}
});
