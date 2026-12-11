'use strict';
'require view';
'require dom';
'require poll';
'require ui';
'require rtl9617c-iptv-v2.common as iptv';

return view.extend({
	handleSave: null,
	handleSaveApply: null,
	handleReset: null,

	load: function() {
		iptv.ensureCss();
		return Promise.all([
			iptv.callStatus(),
			iptv.callGetNeighbors()
		]);
	},

	render: function(loaded) {
		var state = (loaded && loaded[0]) || {};
		var nbData = (loaded && loaded[1]) || {};
		var neighbors = nbData.neighbors || [];
		var portMap = (nbData.port_map && Object.keys(nbData.port_map).length)
			? nbData.port_map
			: ((state.hw && state.hw.port_map) || {});
		var lanMac = nbData.lan_mac || (state.config && state.config.env && state.config.env.lan_mac) || '';

		var cfgForm = Object.assign({}, (state.config && state.config.hw_m2u) || {});
		var newRule = {
			name: '',
			enabled: true,
			group_ip: '',
			group_port: '5140',
			dst_ip: '',
			dst_port: '5140',
			dst_mac: '',
			src_mac: lanMac,
			out_ldpid: 25,
			strip_rtp: true,
			vid: 0,
			out_vid: 0
		};
		var busy = false;

		var topHost = E('div');
		var cfgHost = E('div');
		var addHost = E('div');
		var tblHost = E('div');

		function renderTop() {
			var pe = state.pe || {};
			var hw = state.hw || {};
			var bk = state.backends || {};
			var mode = (state.config && state.config.uplink && state.config.uplink.mode) || 'off';
			var banners = [];

			if (pe.wfo_managed) {
				banners.push(E('div', { 'class': 'ri-banner is-warn' }, [
					E('div', { 'class': 'ri-banner-body' }, [
						E('div', { 'class': 'ri-banner-title' }, _('PE0/PE1 当前被无线 WFO 占用')),
						E('div', {}, _('本无线光猫在 PE0/PE1 上运行 pe-radio.bin 以加速 Wi-Fi 6/7。PE 0-CPU M2U 仅在有线光猫（如 PT1500）上可用，或在 PE 面板中将 PE 模式切换为“有线卸载”后可用。'))
					])
				]));
			} else if (!pe.driver_loaded) {
				banners.push(E('div', { 'class': 'ri-banner is-warn' }, [
					E('div', { 'class': 'ri-banner-body' }, [
						E('div', { 'class': 'ri-banner-title' }, _('rtl9617c-pe 驱动未加载')),
						E('div', {}, _('安装 rtl9617c-pe-offload（v3.2.0+）以启用 Taroko PE0/PE1 0% ARM CPU 硬件 M2U 卸载。'))
					])
				]));
			} else if (mode !== 'l3_fusion') {
				banners.push(E('div', { 'class': 'ri-banner is-info' }, [
					E('div', { 'class': 'ri-banner-body' }, [
						E('div', { 'class': 'ri-banner-title' }, _('将上行切换为“一体化 L3 融合”以激活')),
						E('div', {}, _('您可以在下方预配置 PE M2U 规则；当“概览与拓扑”模式设为“一体化 L3 融合”后，它们会自动生效。'))
					])
				]));
			}

			var cores = pe.cores || [];
			var cards = cores.map(function(c) {
				var cls = c.m2u_active ? 'is-good' : (c.mode === 'wifi_wfo' ? 'is-warn' : '');
				var badge = c.m2u_active ? _('M2U 在线 · 0% CPU') : (c.mode === 'wifi_wfo' ? _('Wi-Fi WFO') : (c.state || _('关')));
				return E('div', { 'class': 'ri-kpi ' + cls }, [
					E('div', { 'class': 'ri-kpi-head' }, [
						E('span', { 'class': 'ri-kpi-label' }, 'Taroko PE' + c.core + ' (800 MHz)'),
						E('span', { 'class': 'ri-pill ' + cls }, badge)
					]),
					E('div', { 'class': 'ri-kpi-value' }, iptv.fmtCount(c.m2u_packets || 0) + ' pkts'),
					E('div', { 'class': 'ri-kpi-sub' },
						iptv.fmtBytes(c.m2u_bytes || 0) + ' · ' +
						_('丢弃数') + ': ' + (c.m2u_drops || 0) + ' · ' +
						_('PE 利用率') + ': ' + ((Number(c.util_permille || 0)) / 10).toFixed(1) + '%')
				]);
			});

			cards.push(E('div', { 'class': 'ri-kpi ' + ((hw.m2u_cls_rules && hw.m2u_cls_rules.length) ? 'is-info' : '') }, [
				E('div', { 'class': 'ri-kpi-head' }, [
					E('span', { 'class': 'ri-kpi-label' }, _('L3FE CLS TCAM（槽位 80-95）')),
					E('span', { 'class': 'ri-pill is-info' }, (hw.m2u_cls_rules ? hw.m2u_cls_rules.length : 0) + ' / 16')
				]),
				E('div', { 'class': 'ri-kpi-value' }, (hw.m2u_cls_rules ? hw.m2u_cls_rules.length : 0) + ' ' + _('生效中的导流')),
				E('div', { 'class': 'ri-kpi-sub' }, _('硬件将 UDP 组播直接重定向到 PE0/PE1'))
			]));

			var jRun = bk.m2u_joiner && bk.m2u_joiner.running;
			cards.push(E('div', { 'class': 'ri-kpi ' + (jRun ? 'is-good' : '') }, [
				E('div', { 'class': 'ri-kpi-head' }, [
					E('span', { 'class': 'ri-kpi-label' }, _('IGMP 成员保持器')),
					E('span', { 'class': 'ri-pill ' + (jRun ? 'is-good' : '') }, jRun ? _('已订阅') : _('空闲'))
				]),
				E('div', { 'class': 'ri-kpi-value' }, jRun ? '0.0% CPU' : _('已停止')),
				E('div', { 'class': 'ri-kpi-sub' }, _('在 CLS 绕过 ARM 的同时保持上游 OLT 推流'))
			]));

			dom.content(topHost, banners.concat([ E('div', { 'class': 'ri-kpi-grid' }, cards) ]));
		}

		function renderCfg() {
			var pe = state.pe || {};
			var saveBtn = E('button', {
				'type': 'button',
				'class': 'ri-btn ri-btn-primary',
				'disabled': (busy || pe.wfo_managed) ? 'disabled' : null,
				'click': function() {
					busy = true;
					renderCfg();
					iptv.callSaveM2uConfig(cfgForm).then(function(res) {
						busy = false;
						if (res && res.ok) {
							ui.addNotification(null, E('p', _('PE 0-CPU M2U 引擎设置已保存并应用。')), 'info');
							return iptv.callStatus().then(function(st) {
								state = st;
								Object.assign(cfgForm, (st.config && st.config.hw_m2u) || {});
								renderTop();
								renderCfg();
								renderTables();
							});
						} else {
							ui.addNotification(null, E('p', (res && res.error) || _('保存 M2U 设置失败。')), 'danger');
							renderCfg();
						}
					}, function(err) {
						busy = false;
						ui.addNotification(null, E('p', String(err && err.message || err)), 'danger');
						renderCfg();
					});
				}
			}, busy ? _('应用中...') : _('应用引擎设置'));

			dom.content(cfgHost, [
				E('div', { 'class': 'ri-card' }, [
					E('div', { 'class': 'ri-card-head' }, [
						E('div', {}, [
							E('h3', { 'class': 'ri-card-title' }, _('Taroko PE 0-CPU 硬件 M2U 引擎')),
							E('p', { 'class': 'ri-card-desc' }, _('在 800 MHz Taroko MIPS-I PE 上进行 1 对 N 组播转单播报文改写，支持 RFC 1624 校验和更新，并可选剥离 12 字节 RTP 头。'))
						])
					]),
					E('div', { 'class': 'ri-check-row' }, [
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': cfgForm.enabled ? 'checked' : null,
								'disabled': pe.wfo_managed ? 'disabled' : null,
								'change': function(ev) { cfgForm.enabled = ev.target.checked; }
							}),
							E('span', {}, _('启用 PE 0-CPU 硬件 M2U 卸载'))
						]),
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': cfgForm.auto_cls !== false ? 'checked' : null,
								'change': function(ev) { cfgForm.auto_cls = ev.target.checked; }
							}),
							E('span', {}, _('自动写入 L3FE CLS TCAM（WAN 槽位 80-95）'))
						]),
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': cfgForm.auto_joiner !== false ? 'checked' : null,
								'change': function(ev) { cfgForm.auto_joiner = ev.target.checked; }
							}),
							E('span', {}, _('自动 IGMP 上行加入器'))
						])
					]),
					E('div', { 'class': 'ri-form-grid' }, [
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('目标包引擎核心')),
							E('select', {
								'change': function(ev) { cfgForm.pe_core = Number(ev.target.value); }
							}, [
								E('option', { 'value': '1', 'selected': Number(cfgForm.pe_core) !== 0 ? 'selected' : null }, _('PE1（推荐 — 将 PE0 留给 FQ-CoDel）')),
								E('option', { 'value': '0', 'selected': Number(cfgForm.pe_core) === 0 ? 'selected' : null }, _('PE0（LDPID 0x14）'))
							])
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('IGMP 加入器刷新间隔（秒）')),
							E('input', {
								'type': 'number', 'min': '0', 'max': '3600',
								'value': String(cfgForm.rejoin_interval != null ? cfgForm.rejoin_interval : 60),
								'input': function(ev) { cfgForm.rejoin_interval = Number(ev.target.value) || 0; }
							}),
							E('span', { 'class': 'ri-help' }, _('周期性 IGMP 成员刷新（0 = 仅由内核查询驱动）。'))
						])
					]),
					E('div', { 'class': 'ri-footer' }, [
						E('span', { 'class': 'ri-help' }, _('在所选核心上保留现有 PE 功能（FQ-CoDel、SRv6、Direct-RX）。')),
						E('div', { 'class': 'ri-actions' }, [ saveBtn ])
					])
				])
			]);
		}

		function renderAddForm() {
			var channels = (state.config && state.config.channels) || [];

			var nbOpts = [ E('option', { 'value': '' }, _('-- 选择活动 LAN 设备（自动填充 IP、MAC 和 LDPID） --')) ];
			neighbors.forEach(function(n, idx) {
				var lbl = (n.hostname ? (n.hostname + ' · ') : '') + n.ip + ' · ' + n.mac + ' (' + (n.port || 'br-lan') + ' -> ' + iptv.ldpidLabel(n.ldpid, portMap) + ')';
				nbOpts.push(E('option', { 'value': String(idx) }, lbl));
			});

			var chOpts = [ E('option', { 'value': '' }, _('-- 或选择已保存的频道 --')) ];
			channels.forEach(function(c, idx) {
				chOpts.push(E('option', { 'value': String(idx) }, c.name + ' (' + c.group_ip + ':' + c.group_port + ')'));
			});

			dom.content(addHost, [
				E('div', { 'class': 'ri-card' }, [
					E('div', { 'class': 'ri-card-head' }, [
						E('div', {}, [
							E('h3', { 'class': 'ri-card-title' }, _('添加硬件 M2U 扇出规则（最多 16 条）')),
							E('p', { 'class': 'ri-card-desc' }, _('共享同一组播组 IP:端口的多条规则会自动在 PE 硬件中使用单个 CLS TCAM 槽位进行 1 对 N 扇出。'))
						]),
						E('button', {
							'type': 'button',
							'class': 'ri-btn ri-btn-sm ri-btn-ghost',
							'click': function() {
								iptv.callGetNeighbors().then(function(nb) {
									neighbors = (nb && nb.neighbors) || [];
									if (nb && nb.lan_mac && !newRule.src_mac)
										newRule.src_mac = nb.lan_mac;
									renderAddForm();
									ui.addNotification(null, E('p', _('已刷新 LAN ARP 和桥接 FDB 表。')), 'info');
								});
							}
						}, _('刷新 LAN 设备'))
					]),
					E('div', { 'class': 'ri-form-grid' }, [
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('快速填充 LAN 接收端')),
							E('select', {
								'change': function(ev) {
									var v = ev.target.value;
									if (v === '') return;
									var nb = neighbors[Number(v)];
									if (!nb) return;
									newRule.dst_ip = nb.ip;
									newRule.dst_mac = nb.mac;
									newRule.out_ldpid = nb.ldpid;
									if (!newRule.name && nb.hostname)
										newRule.name = nb.hostname;
									if (!newRule.src_mac && lanMac)
										newRule.src_mac = lanMac;
									renderAddForm();
								}
							}, nbOpts)
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('快速填充频道')),
							E('select', {
								'change': function(ev) {
									var v = ev.target.value;
									if (v === '') return;
									var c = channels[Number(v)];
									if (!c) return;
									newRule.group_ip = c.group_ip;
									newRule.group_port = String(c.group_port);
									newRule.dst_port = String(c.group_port);
									newRule.strip_rtp = (c.proto !== 'udp');
									if (!newRule.name)
										newRule.name = c.name;
									renderAddForm();
								}
							}, chOpts)
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('规则标签')),
							E('input', {
								'type': 'text',
								'value': newRule.name,
								'placeholder': _('例如 LivingRoom-4K'),
								'input': function(ev) { newRule.name = ev.target.value; }
							})
						])
					]),
					E('div', { 'class': 'ri-form-grid' }, [
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('源组播 IP（224.0.0.0/4）')),
							E('input', {
								'type': 'text',
								'value': newRule.group_ip,
								'placeholder': '239.45.3.209',
								'input': function(ev) { newRule.group_ip = ev.target.value; }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('源组播 UDP 端口')),
							E('input', {
								'type': 'number', 'min': '1', 'max': '65535',
								'value': String(newRule.group_port || ''),
								'placeholder': '5140',
								'input': function(ev) { newRule.group_port = ev.target.value; }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('目标 LAN 单播 IP')),
							E('input', {
								'type': 'text',
								'value': newRule.dst_ip,
								'placeholder': '192.168.1.50',
								'input': function(ev) { newRule.dst_ip = ev.target.value; }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('目标单播 UDP 端口')),
							E('input', {
								'type': 'number', 'min': '1', 'max': '65535',
								'value': String(newRule.dst_port || ''),
								'placeholder': '5140',
								'input': function(ev) { newRule.dst_port = ev.target.value; }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('目标客户端 MAC')),
							E('input', {
								'type': 'text',
								'value': newRule.dst_mac,
								'placeholder': 'aa:bb:cc:dd:ee:ff',
								'input': function(ev) { newRule.dst_mac = ev.target.value; }
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('出口硬件端口（LDPID）')),
							E('select', {
								'change': function(ev) { newRule.out_ldpid = Number(ev.target.value); }
							}, (function() {
								var opts = [
									E('option', { 'value': '25', 'selected': Number(newRule.out_ldpid) === 25 ? 'selected' : null }, _('自动 L3FE 重注入（LDPID 25 / 0x19）'))
								];
								var pKeys = Object.keys(portMap).sort();
								if (pKeys.length) {
									pKeys.forEach(function(pk) {
										var lid = Number(portMap[pk]);
										opts.push(E('option', {
											'value': String(lid),
											'selected': Number(newRule.out_ldpid) === lid ? 'selected' : null
										}, pk.toUpperCase() + ' Direct Wire (LDPID ' + lid + ')'));
									});
								} else {
									[0, 1, 2, 3, 6].forEach(function(lid) {
										opts.push(E('option', {
											'value': String(lid),
											'selected': Number(newRule.out_ldpid) === lid ? 'selected' : null
										}, (lid === 6 ? '2.5G LAN' : ('LAN' + (lid + 1))) + ' Direct Wire (LDPID ' + lid + ')'));
									});
								}
								return opts;
							})()),
							E('span', { 'class': 'ri-help' }, _('直连 LAN 口完全绕过 L2FE（从板级 DTS 读取真实硬件 LDPID，例如 PT1500 2.5G LAN1 = LDPID 6）。'))
						])
					]),
					E('div', { 'class': 'ri-check-row' }, [
						E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': newRule.strip_rtp ? 'checked' : null,
								'change': function(ev) { newRule.strip_rtp = ev.target.checked; }
							}),
							E('span', {}, _('在 PE 中剥离 12 字节 RTP 头（输出纯 MPEG-TS over UDP，供 VLC/PotPlayer/FFmpeg 使用）'))
						])
					]),
					E('div', { 'class': 'ri-footer' }, [
						E('span', { 'class': 'ri-help' }, _('播放器端点') + ': ' + (newRule.strip_rtp ? 'VLC udp://@:' : 'VLC rtp://@:') + (newRule.dst_port || '5140') + ' · ' + (newRule.strip_rtp ? 'PotPlayer udp://0.0.0.0:' : 'PotPlayer rtp://0.0.0.0:') + (newRule.dst_port || '5140')),
						E('button', {
							'type': 'button',
							'class': 'ri-btn ri-btn-primary',
							'click': function() {
								var payload = Object.assign({}, newRule, {
									src_mac: newRule.src_mac || lanMac
								});
								iptv.callSaveM2uRule(payload).then(function(res) {
									if (res && res.ok) {
										ui.addNotification(null, E('p', _('硬件 M2U 规则已保存并写入 PE。')), 'info');
										newRule.name = '';
										newRule.dst_ip = '';
										newRule.dst_mac = '';
										return iptv.callStatus().then(function(st) {
											state = st;
											renderTop();
											renderAddForm();
											renderTables();
										});
									} else {
										ui.addNotification(null, E('p', (res && res.error) || _('保存 M2U 规则失败。')), 'danger');
									}
								}, function(err) {
									ui.addNotification(null, E('p', String(err && err.message || err)), 'danger');
								});
							}
						}, _('添加并写入规则'))
					])
				])
			]);
		}

		function renderTables() {
			var cfgRules = (state.config && state.config.hw_m2u && state.config.hw_m2u.rules) || [];
			var pe = state.pe || {};
			var targetCore = Number((state.config && state.config.hw_m2u && state.config.hw_m2u.pe_core) != null ? state.config.hw_m2u.pe_core : 1);
			var hwRules = (pe.cores && pe.cores[targetCore] && pe.cores[targetCore].m2u_rules) || [];

			function findHwStats(r) {
				for (var i = 0; i < hwRules.length; i++) {
					var h = hwRules[i];
					if (h.group_ip === r.group_ip && Number(h.group_port) === Number(r.group_port) &&
					    h.dst_ip === r.dst_ip && Number(h.dst_port) === Number(r.dst_port))
						return h;
				}
				return null;
			}

			var ruleRows = cfgRules.length ? cfgRules.map(function(r) {
				var hs = findHwStats(r);
				return E('tr', {}, [
					E('td', {}, [
						E('strong', {}, r.name || (r.group_ip + ' -> ' + r.dst_ip)),
						E('div', { 'class': 'ri-help' }, r.strip_rtp ? _('RTP 剥离已开启（MPEG-TS）') : _('原始 RTP/UDP'))
					]),
					E('td', { 'class': 'ri-mono' }, r.group_ip + ':' + r.group_port),
					E('td', { 'class': 'ri-mono' }, [
						E('div', {}, r.dst_ip + ':' + r.dst_port),
						E('div', { 'class': 'ri-help' }, r.dst_mac + ' · ' + iptv.ldpidLabel(r.out_ldpid, portMap))
					]),
					E('td', {}, hs
						? E('span', { 'class': 'ri-pill is-good' }, 'PE' + targetCore + ' #' + hs.idx)
						: E('span', { 'class': 'ri-pill' }, r.enabled ? _('待处理') : _('已禁用'))),
					E('td', { 'class': 'ri-mono' }, hs ? (iptv.fmtCount(hs.packets) + ' / ' + iptv.fmtBytes(hs.bytes)) : '--'),
					E('td', {}, E('div', { 'class': 'ri-actions' }, [
						E('button', {
							'type': 'button',
							'class': 'ri-btn ri-btn-sm ri-btn-danger',
							'click': function() {
								iptv.callDeleteM2uRule(r.id).then(function() {
									return iptv.callStatus().then(function(st) {
										state = st;
										renderTop();
										renderTables();
									});
								});
							}
						}, _('删除'))
					]))
				]);
			}) : [ E('tr', {}, [ E('td', { 'colspan': '6', 'class': 'ri-empty' }, _('尚未配置 PE 0-CPU M2U 规则。')) ]) ];

			var clsRules = (state.hw && state.hw.m2u_cls_rules) || [];
			var clsRows = clsRules.length ? clsRules.map(function(c) {
				return E('tr', {}, [
					E('td', { 'class': 'ri-mono' }, 'wan #' + c.slot + ' (hw ' + c.hw_row + ')'),
					E('td', { 'class': 'ri-mono' }, (c.dst || '-') + (c.dport ? (':' + c.dport) : '')),
					E('td', { 'class': 'ri-mono' }, c.vid ? ('VLAN ' + c.vid) : _('任意')),
					E('td', { 'class': 'ri-mono' }, 'redirect -> ldpid=' + (c.ldpid || '-'))
				]);
			}) : [ E('tr', {}, [ E('td', { 'colspan': '4', 'class': 'ri-empty' }, _('WAN 80-95 中无生效的 L3FE CLS TCAM M2U 重定向槽位。')) ]) ];

			dom.content(tblHost, [
				E('div', { 'class': 'ri-card' }, [
					E('div', { 'class': 'ri-card-head' }, [
						E('div', {}, [
							E('h3', { 'class': 'ri-card-title' }, _('生效中的 PE 0-CPU 硬件 M2U 规则')),
							E('p', { 'class': 'ri-card-desc' }, _('每条规则的实时硬件计数器，直接读取自 Taroko PE 一致性共享内存。'))
						])
					]),
					E('div', { 'class': 'ri-table-wrap', 'style': 'margin-bottom:16px' }, [
						E('table', { 'class': 'ri-table' }, [
							E('thead', {}, [
								E('tr', {}, [
									E('th', {}, _('规则')),
									E('th', {}, _('组播源')),
									E('th', {}, _('单播目标')),
									E('th', {}, _('硬件槽位')),
									E('th', {}, _('PE 包数 / 字节数')),
									E('th', {}, _('操作'))
								])
							]),
							E('tbody', {}, ruleRows)
						])
					]),
					E('h3', { 'class': 'ri-card-title', 'style': 'margin-bottom:10px' }, _('L3FE CLS TCAM 硬件重定向槽位（WAN 80-95）')),
					E('div', { 'class': 'ri-table-wrap' }, [
						E('table', { 'class': 'ri-table' }, [
							E('thead', {}, [
								E('tr', {}, [
									E('th', {}, _('CLS 槽位')),
									E('th', {}, _('匹配目标/端口')),
									E('th', {}, _('VLAN')),
									E('th', {}, _('硬件动作'))
								])
							]),
							E('tbody', {}, clsRows)
						])
					])
				])
			]);
		}

		renderTop();
		renderCfg();
		renderAddForm();
		renderTables();

		poll.add(function() {
			return iptv.callStatus().then(function(st) {
				if (st && st.config) {
					state = st;
					renderTop();
					renderTables();
				}
			}).catch(function() {});
		}, 4);

		return E('div', { 'class': 'rtliptv' }, [
			E('div', { 'class': 'ri-header' }, [
				E('div', {}, [
					E('div', { 'class': 'ri-eyebrow' }, 'RTL9617C · IPTV v2 · Scheme B'),
					E('h2', {}, _('Taroko PE 0% CPU 硬件 M2U')),
					E('p', { 'class': 'ri-subtitle' }, _('真正 0% ARM CPU 组播转单播卸载：L3FE CLS TCAM -> L3QM Direct-RX -> 800 MHz Taroko PE0/PE1 1 对 N 改写 -> DMA LSO 线上发送。'))
				])
			]),
			topHost,
			cfgHost,
			addHost,
			tblHost
		]);
	}
});
