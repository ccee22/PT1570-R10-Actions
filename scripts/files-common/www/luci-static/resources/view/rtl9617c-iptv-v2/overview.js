'use strict';
'require view';
'require dom';
'require poll';
'require ui';
'require rtl9617c-iptv-v2.common as iptv';

var MODES = [
	{
		id: 'off',
		title: _('已禁用'),
		badge: _('关'),
		desc: _('禁用受管 IPTV 接口，将移动的 LAN 口恢复到 br-lan，并停止 IPTV 代理和 PE M2U。')
	},
	{
		id: 'dedicated',
		title: _('专用机顶盒口'),
		badge: _('L2 ASIC'),
		desc: _('将 PON IPTV VLAN 直接桥接到指定 LAN 口，适用于需要运营商 DHCP/认证透传的机顶盒。')
	},
	{
		id: 'single_line',
		title: _('单线 VLAN'),
		badge: _('L2 ASIC'),
		desc: _('在一根网线上同时承载互联网（untagged）和 IPTV（802.1Q  tagged VLAN），接至网管交换机或支持 VLAN 的路由器。')
	},
	{
		id: 'l3_fusion',
		title: _('一体化 L3 融合'),
		badge: _('推荐'),
		desc: _('在 L3 终结 IPTV，支持电信/联通 Option 60/121 认证与隔离路由、L3 ASIC 组播、内置 MSD/FCC HTTP 代理和 PE 0-CPU M2U。')
	}
];

var ISP_PRESETS = [
	{
		id: 'ct_single',
		label: _('中国电信（VLAN 43 · 静态）'),
		apply: {
			mode: 'l3_fusion', upstream_tagged: true, upstream_vid: '43', mcast_vid: '',
			upstream_pcp: '4', mcast_pcp: '', l3_proto: 'static', l3_ipaddr: '10.254.254.2/30',
			l3_gateway: '', auth_type: 'none', ip4table: 108, sync_opt121_main: true
		}
	},
	{
		id: 'ct_dual',
		label: _('中国电信双 VLAN（45 + 51 · Opt60/121）'),
		apply: {
			mode: 'l3_fusion', upstream_tagged: true, upstream_vid: '45', mcast_vid: '51',
			upstream_pcp: '4', mcast_pcp: '4', l3_proto: 'dhcp', auth_type: 'ascii',
			l3_vendorid: 'CTCIPTV', reqopts: '1 3 6 15 28 33 121 249',
			ip4table: 108, sync_opt121_main: true
		}
	},
	{
		id: 'bj_cu_dual',
		label: _('北京联通（3961 + 4000 · 共享 WAN）'),
		apply: {
			mode: 'l3_fusion', upstream_tagged: true, upstream_vid: '3961', mcast_vid: '4000',
			upstream_pcp: '', mcast_pcp: '', l3_proto: 'dhcp', auth_type: 'none',
			l3_vendorid: '', reqopts: '1 3 6 15 28 33 121 249',
			ip4table: 108, sync_opt121_main: true
		}
	},
	{
		id: 'cu_single',
		label: _('中国联通（VLAN 3964 · Opt60/121）'),
		apply: {
			mode: 'l3_fusion', upstream_tagged: true, upstream_vid: '3964', mcast_vid: '',
			upstream_pcp: '4', mcast_pcp: '', l3_proto: 'dhcp', auth_type: 'ascii',
			l3_vendorid: 'CUIPTV', reqopts: '1 3 6 15 28 33 121 249',
			ip4table: 108, sync_opt121_main: true
		}
	},
	{
		id: 'cm_single',
		label: _('中国移动（VLAN 42 · DHCP）'),
		apply: {
			mode: 'l3_fusion', upstream_tagged: true, upstream_vid: '42', mcast_vid: '',
			upstream_pcp: '', mcast_pcp: '', l3_proto: 'dhcp', auth_type: 'none',
			l3_vendorid: '', reqopts: '1 3 6 15 28 33 121 249',
			ip4table: 108, sync_opt121_main: true
		}
	}
];

function backendDisplayName(id) {
	if (id === 'rtl9617c_msd') return 'rtl9617c-iptv-msd';
	return id || 'rtl9617c-iptv-msd';
}

return view.extend({
	handleSave: null,
	handleSaveApply: null,
	handleReset: null,

	load: function() {
		iptv.ensureCss();
		return iptv.callStatus();
	},

	buildKpiStrip: function(st) {
		var cfg = st.config || {};
		var up = cfg.uplink || {};
		var px = cfg.http_proxy || {};
		var hw = st.hw || {};
		var bk = st.backends || {};
		var pe = st.pe || {};
		var rt = st.runtime || {};
		var msd = st.msd_status || null;
		var dh = st.dhcp_state || {};
		var lease = dh.lease || {};
		var opt121 = dh.opt121_routes || [];

		var mceCls = (hw.mcast_hw && hw.mce_ready) ? 'is-good' : 'is-warn';
		var mceTitle = hw.mcast_hw ? (hw.mce_ready ? _('硬件 MCE 活动中') : _('硬件 MCE 待机')) : _('仅软件');

		var pxRunning = (px.backend === 'rtl9617c_msd' && bk.rtl9617c_msd && bk.rtl9617c_msd.running) ||
		                (px.backend === 'rtp2httpd' && bk.rtp2httpd && bk.rtp2httpd.running) ||
		                (px.backend === 'msd_lite' && bk.msd_lite && bk.msd_lite.running) ||
		                (px.backend === 'udpxy' && bk.udpxy && bk.udpxy.running);
		var pxCls = pxRunning ? 'is-good' : (px.enabled ? 'is-warn' : '');
		var pxStatus = pxRunning ? _('运行中') : (px.enabled ? _('已配置') : _('关'));
		var pxSub = (px.backend === 'rtl9617c_msd' && msd && msd.running)
			? (String(msd.active_channels || 0) + ' ' + _('频道') + ' · ' +
			   String(msd.active_clients || 0) + ' ' + _('客户端') + ' · ' +
			   iptv.fmtMbps(msd.total_kbps || 0))
			: ((px.fcc_enabled ? 'FCC ' : '') +
			   (px.backend === 'rtp2httpd' && px.zerocopy_on_send ? 'Zero-Copy ' : '') +
			   (px.rtsp_enabled ? 'RTSP' : ''));

		var peCores = pe.cores || [];
		var m2uPkts = 0, m2uBytes = 0, m2uActive = false;
		for (var i = 0; i < peCores.length; i++) {
			m2uPkts += Number(peCores[i].m2u_packets || 0);
			m2uBytes += Number(peCores[i].m2u_bytes || 0);
			if (peCores[i].m2u_active)
				m2uActive = true;
		}
		var peCls = m2uActive ? 'is-info' : (pe.wfo_managed ? 'is-warn' : '');
		var peVal = pe.wfo_managed ? _('Wi-Fi WFO') : (m2uActive ? iptv.fmtCount(m2uPkts) + ' pkts' : _('待机'));
		var peSub = pe.wfo_managed
			? _('PE0/PE1 被无线 WFO 占用；请使用 HTTP 代理 + ASIC MCE')
			: (m2uActive
				? (iptv.fmtBytes(m2uBytes) + ' · ' + (hw.m2u_cls_rules ? hw.m2u_cls_rules.length : 0) + ' CLS')
				: _('0% ARM CPU 硬件 1 对 N UDP/RTP 卸载'));

		var upActive = up.mode && up.mode !== 'off';
		var upCls = upActive ? (rt.up_operstate === 'up' ? 'is-good' : 'is-accent') : '';
		var upVal = upActive ? (lease.ip ? lease.ip : rt.up_dev) : _('已禁用');
		var upSub = upActive
			? ((lease.ip ? (rt.up_dev + ' · ') : '') +
			   (rt.mcast_dev ? (rt.mcast_dev + ' · ') : '') +
			   (opt121.length ? ('Opt121:' + opt121.length + ' · ') : '') +
			   (bk.omcproxy && bk.omcproxy.running ? 'omcproxy ON' : 'omcproxy OFF') +
			   (bk.m2u_joiner && bk.m2u_joiner.running ? ' · joiner ON' : ''))
			: _('在下方选择模式以启用 IPTV');

		return E('div', { 'class': 'ri-kpi-grid' }, [
			E('div', { 'class': 'ri-kpi ' + mceCls }, [
				E('div', { 'class': 'ri-kpi-head' }, [
					E('span', { 'class': 'ri-kpi-label' }, _('ASIC MCE 复制')),
					E('span', { 'class': 'ri-pill ' + mceCls }, mceTitle)
				]),
				E('div', { 'class': 'ri-kpi-value' }, iptv.fmtCount(hw.mce_out || 0)),
				E('div', { 'class': 'ri-kpi-sub' },
					_('入') + ': ' + iptv.fmtCount(hw.mce_in || 0) + ' · ' +
					_('L3 流') + ': ' + (hw.l3_flows ? hw.l3_flows.length : 0) + ' · ' +
					_('L2 MDB') + ': ' + (hw.mdb_groups ? hw.mdb_groups.length : 0))
			]),
			E('div', { 'class': 'ri-kpi ' + pxCls }, [
				E('div', { 'class': 'ri-kpi-head' }, [
					E('span', { 'class': 'ri-kpi-label' }, _('HTTP 单播代理')),
					E('span', { 'class': 'ri-pill ' + pxCls }, pxStatus)
				]),
				E('div', { 'class': 'ri-kpi-value' }, backendDisplayName(px.backend) + ':' + (px.port || 5140)),
				E('div', { 'class': 'ri-kpi-sub' }, pxSub || _('HTTP 组播转单播中继'))
			]),
			E('div', { 'class': 'ri-kpi ' + peCls }, [
				E('div', { 'class': 'ri-kpi-head' }, [
					E('span', { 'class': 'ri-kpi-label' }, _('PE 0-CPU M2U')),
					E('span', { 'class': 'ri-pill ' + peCls }, m2uActive ? _('0% CPU') : (pe.wfo_managed ? _('WFO') : _('空闲')))
				]),
				E('div', { 'class': 'ri-kpi-value' }, peVal),
				E('div', { 'class': 'ri-kpi-sub' }, peSub)
			]),
			E('div', { 'class': 'ri-kpi ' + upCls }, [
				E('div', { 'class': 'ri-kpi-head' }, [
					E('span', { 'class': 'ri-kpi-label' }, _('上行与控制')),
					E('span', { 'class': 'ri-pill ' + upCls }, upActive ? (rt.up_operstate || 'down') : _('关'))
				]),
				E('div', { 'class': 'ri-kpi-value' }, upVal),
				E('div', { 'class': 'ri-kpi-sub' }, upSub)
			])
		]);
	},

	buildTopology: function(form, st) {
		var mode = form.mode;
		var upDev = form.upstream_tagged
			? ('pon0.' + (form.upstream_vid || '?'))
			: 'pon0';
		var mcastDev = form.mcast_vid ? ('pon0.' + form.mcast_vid) : null;
		var px = (st.config && st.config.http_proxy) || {};
		var m2 = (st.config && st.config.hw_m2u) || {};
		var pe = st.pe || {};

		var lanes = [];
		if (mode === 'off') {
			lanes.push(E('div', { 'class': 'ri-lane' }, [
				E('div', { 'class': 'ri-lane-meta' }, [
					E('span', { 'class': 'ri-lane-title' }, _('IPTV 管线已禁用')),
					E('span', { 'class': 'ri-lane-sub' }, _('所有 LAN 口保留在 br-lan；无 IPTV 桥、代理或 PE M2U 规则生效。'))
				]),
				E('span', { 'class': 'ri-pill' }, _('关'))
			]));
		} else if (mode === 'dedicated') {
			lanes.push(E('div', { 'class': 'ri-lane is-on' }, [
				E('div', { 'class': 'ri-lane-meta' }, [
					E('span', { 'class': 'ri-lane-title' }, _('L2 ASIC 桥接（br-iptv · mcast_hw=1）')),
					E('span', { 'class': 'ri-lane-sub' }, _('专用机顶盒口') + ': ' + ((form.lan_ports && form.lan_ports.length) ? form.lan_ports.join(', ') : _('未选择')))
				]),
				E('span', { 'class': 'ri-pill is-good' }, _('0% CPU'))
			]));
		} else if (mode === 'single_line') {
			lanes.push(E('div', { 'class': 'ri-lane is-on' }, [
				E('div', { 'class': 'ri-lane-meta' }, [
					E('span', { 'class': 'ri-lane-title' }, _('L2 单线 802.1Q 复用（br-iptv）')),
					E('span', { 'class': 'ri-lane-sub' },
						((form.lan_ports && form.lan_ports.length) ? form.lan_ports.join(', ') : _('未选择')) +
						' · VLAN ' + (form.downstream_vid || '?') +
						(form.downstream_pcp !== '' ? (' · PCP ' + form.downstream_pcp) : ''))
				]),
				E('span', { 'class': 'ri-pill is-good' }, _('0% CPU'))
			]));
		} else {
			lanes.push(E('div', { 'class': 'ri-lane ' + (form.l3_omcproxy ? 'is-on' : '') }, [
				E('div', { 'class': 'ri-lane-meta' }, [
					E('span', { 'class': 'ri-lane-title' }, _('通道 1 · L3 ASIC 组播（omcproxy + L3FE MCE）')),
					E('span', { 'class': 'ri-lane-sub' }, _('原生 rtp:// / udp:// 组播至 LAN 内机顶盒、Kodi、VLC'))
				]),
				E('span', { 'class': 'ri-pill ' + (form.l3_omcproxy ? 'is-good' : '') }, form.l3_omcproxy ? _('活动中 · 0% CPU') : _('关'))
			]));
			lanes.push(E('div', { 'class': 'ri-lane ' + (px.enabled ? 'is-on' : '') }, [
				E('div', { 'class': 'ri-lane-meta' }, [
					E('span', { 'class': 'ri-lane-title' }, _('通道 2 · HTTP/TCP 单播代理') + ' (' + backendDisplayName(px.backend) + ')'),
					E('span', { 'class': 'ri-lane-sub' }, _('Wi-Fi 手机、Apple TV、智能电视、Web 播放器 · FCC 快速换台 + RTSP'))
				]),
				E('span', { 'class': 'ri-pill ' + (px.enabled ? 'is-accent' : '') }, px.enabled ? (':' + (px.port || 5140)) : _('在标签页 2 中配置'))
			]));
			lanes.push(E('div', { 'class': 'ri-lane ' + (m2.enabled && !pe.wfo_managed ? 'is-on' : '') }, [
				E('div', { 'class': 'ri-lane-meta' }, [
					E('span', { 'class': 'ri-lane-title' }, _('通道 3 · Taroko PE 0-CPU 硬件 M2U（CLS -> PE -> DMA LSO）')),
					E('span', { 'class': 'ri-lane-sub' }, _('直接 1 对 N UDP/RTP 组播转单播卸载，完全绕过 ARM CPU'))
				]),
				E('span', { 'class': 'ri-pill ' + (pe.wfo_managed ? 'is-warn' : (m2.enabled ? 'is-info' : '')) },
					pe.wfo_managed ? _('WFO 占用') : (m2.enabled ? ('PE' + (m2.pe_core || 1) + ' · 0% CPU') : _('在标签页 3 中配置')))
			]));
		}

		var upMeta = mcastDev
			? (_('认证/IGMP') + ': ' + upDev + ' | ' + _('组播') + ': ' + mcastDev)
			: (_('上行') + ': ' + upDev + (form.upstream_pcp !== '' ? (' (PCP ' + form.upstream_pcp + ')') : ''));
		if (mode === 'l3_fusion' && form.l3_proto === 'dhcp')
			upMeta += ' · Table ' + (form.ip4table || 108) + (form.auth_type && form.auth_type !== 'none' ? (' · Opt60:' + form.auth_type) : '');

		return E('div', { 'class': 'ri-topo' }, [
			E('div', { 'class': 'ri-topo-node ' + (mode !== 'off' ? 'is-active' : '') }, [
				E('div', { 'class': 'ri-topo-node-title' }, [
					E('span', {}, _('PON 光上行')),
					E('span', { 'class': 'ri-pill ' + (mode !== 'off' ? 'is-good' : '') }, mode !== 'off' ? upDev : _('空闲'))
				]),
				E('div', { 'class': 'ri-topo-node-sub' }, upMeta)
			]),
			E('div', { 'class': 'ri-topo-arrow' }, '➔'),
			E('div', { 'class': 'ri-topo-lanes' }, lanes)
		]);
	},

	buildDhcpCard: function(st) {
		var cfg = st.config || {};
		var up = cfg.uplink || {};
		var dh = st.dhcp_state || {};
		var lease = dh.lease || {};
		var routes = dh.opt121_routes || [];
		var opt60 = dh.active_opt60_hex || '';

		if (up.mode !== 'l3_fusion' || (up.l3_proto !== 'dhcp' && !lease.ip && !routes.length && !opt60))
			return null;

		var kvs = [
			E('div', { 'class': 'ri-kv' }, [
				E('div', { 'class': 'ri-kv-label' }, _('IPTV DHCP 租约 IP')),
				E('div', { 'class': 'ri-kv-val' }, lease.ip ? (lease.ip + (lease.subnet ? (' / ' + lease.subnet) : '')) : _('等待租约...'))
			]),
			E('div', { 'class': 'ri-kv' }, [
				E('div', { 'class': 'ri-kv-label' }, _('IPTV 网关')),
				E('div', { 'class': 'ri-kv-val' }, lease.router || '-')
			]),
			E('div', { 'class': 'ri-kv' }, [
				E('div', { 'class': 'ri-kv-label' }, _('隔离表 / DNS')),
				E('div', { 'class': 'ri-kv-val' }, 'Table ' + (lease.ip4table || up.ip4table || 108) + (lease.dns ? (' · ' + lease.dns) : ''))
			]),
			E('div', { 'class': 'ri-kv' }, [
				E('div', { 'class': 'ri-kv-label' }, _('最近租约事件')),
				E('div', { 'class': 'ri-kv-val' }, lease.action ? (lease.action + (lease.updated ? (' · ' + lease.updated) : '')) : _('无'))
			])
		];

		var routeRows = routes.length ? routes.map(function(r) {
			var isDef = (r.dest === '0.0.0.0/0');
			return E('tr', {}, [
				E('td', { 'class': 'ri-mono' }, r.dest),
				E('td', { 'class': 'ri-mono' }, r.gw),
				E('td', { 'class': 'ri-mono' }, 'Table ' + (lease.ip4table || up.ip4table || 108)),
				E('td', {}, isDef
					? E('span', { 'class': 'ri-pill is-warn' }, _('仅隔离（不劫持 WAN）'))
					: (up.sync_opt121_main
						? E('span', { 'class': 'ri-pill is-good' }, _('已同步到主表（metric 208）'))
						: E('span', { 'class': 'ri-pill' }, _('表已隔离'))))
			]);
		}) : [ E('tr', {}, [ E('td', { 'colspan': '4', 'class': 'ri-empty' }, _('尚未收到 Option 121 / 249 无类静态路由。')) ]) ];

		var body = [
			E('div', { 'class': 'ri-card-head' }, [
				E('div', {}, [
					E('h3', { 'class': 'ri-card-title' }, _('实时 DHCP 租约与 Option 121/249 认证路由')),
					E('p', { 'class': 'ri-card-desc' }, _('隔离路由表可防止 IPTV 租约劫持主 WAN 或 TUN 代理，同时干净地开放 EPG/认证/FCC 子网。'))
				]),
				E('span', { 'class': 'ri-pill ' + (lease.ip ? 'is-good' : 'is-accent') },
					lease.ip ? (_('已租约') + ' · ' + routes.length + ' ' + _('路由')) : _('待机'))
			]),
			E('div', { 'class': 'ri-kv-grid' }, kvs)
		];

		if (opt60) {
			body.push(E('div', { 'class': 'ri-url-box', 'style': 'margin-bottom:14px' }, [
				E('span', {}, 'Option 60 (0x3c): ' + opt60),
				E('button', {
					'type': 'button',
					'class': 'ri-btn ri-btn-sm ri-btn-ghost',
					'click': function() { iptv.copyText('0x3c:' + opt60, _('Option 60 十六进制已复制')); }
				}, _('复制十六进制'))
			]));
		}

		body.push(E('div', { 'class': 'ri-table-wrap' }, [
			E('table', { 'class': 'ri-table' }, [
				E('thead', {}, [
					E('tr', {}, [
						E('th', {}, _('目标 CIDR')),
						E('th', {}, _('下一跳网关')),
						E('th', {}, _('路由表')),
						E('th', {}, _('主表策略'))
					])
				]),
				E('tbody', {}, routeRows)
			])
		]));

		return E('div', { 'class': 'ri-card' }, body);
	},

	buildTelemetryTable: function(st) {
		var hw = st.hw || {};
		var l3 = hw.l3_flows || [];
		var mdb = hw.mdb_groups || [];

		var l3Body = l3.length ? l3.map(function(f) {
			return E('tr', {}, [
				E('td', { 'class': 'ri-mono' }, f.family + ' ' + f.proto),
				E('td', { 'class': 'ri-mono' }, f.src + ' -> ' + f.dst),
				E('td', { 'class': 'ri-mono' }, f.in_dev + ' -> ' + f.out_dev),
				E('td', { 'class': 'ri-mono' }, f.ports),
				E('td', { 'class': 'ri-mono' }, iptv.fmtCount(f.pkts)),
				E('td', { 'class': 'ri-mono' }, iptv.fmtBytes(f.bytes))
			]);
		}) : [ E('tr', {}, [ E('td', { 'colspan': '6', 'class': 'ri-empty' }, _('当前无活动的 L3 硬件组播流。')) ]) ];

		var mdbBody = mdb.length ? mdb.map(function(g) {
			return E('tr', {}, [
				E('td', { 'class': 'ri-mono' }, g.addr),
				E('td', { 'class': 'ri-mono' }, String(g.vid)),
				E('td', { 'class': 'ri-mono' }, String(g.mcgid)),
				E('td', { 'class': 'ri-mono' }, String(g.mce)),
				E('td', { 'class': 'ri-mono' }, g.ports),
				E('td', {}, g.host ? E('span', { 'class': 'ri-pill is-accent' }, _('主机')) : E('span', { 'class': 'ri-pill is-good' }, _('仅硬件')))
			]);
		}) : [ E('tr', {}, [ E('td', { 'colspan': '6', 'class': 'ri-empty' }, _('未学习到活动的 L2 MDB 组播组。')) ]) ];

		return E('div', { 'class': 'ri-card' }, [
			E('div', { 'class': 'ri-card-head' }, [
				E('div', {}, [
					E('h3', { 'class': 'ri-card-title' }, _('实时 ASIC 组播遥测（L3FE MCE 和 L2 MDB）')),
					E('p', { 'class': 'ri-card-desc' }, _('由 RTL9617C L3FE / L2FE 芯片卸载的实时硬件组播复制组。'))
				]),
				E('span', { 'class': 'ri-pill ' + (hw.mce_ready ? 'is-good' : 'is-warn') },
					'MCE err=' + (hw.mce_err || '0x00000000') + ' · drop=' + (hw.mce_zero_drop || 0))
			]),
			E('div', { 'class': 'ri-table-wrap', 'style': 'margin-bottom:14px' }, [
				E('table', { 'class': 'ri-table' }, [
					E('thead', {}, [
						E('tr', {}, [
							E('th', {}, _('协议')),
							E('th', {}, _('组播流（源 -> 组）')),
							E('th', {}, _('接口')),
							E('th', {}, _('硬件端口')),
							E('th', {}, _('包数')),
							E('th', {}, _('字节'))
						])
					]),
					E('tbody', {}, l3Body)
				])
			]),
			E('div', { 'class': 'ri-table-wrap' }, [
				E('table', { 'class': 'ri-table' }, [
					E('thead', {}, [
						E('tr', {}, [
							E('th', {}, _('L2 MDB 组')),
							E('th', {}, _('VID')),
							E('th', {}, _('MCGID')),
							E('th', {}, _('MCE')),
							E('th', {}, _('成员端口')),
							E('th', {}, _('路径'))
						])
					]),
					E('tbody', {}, mdbBody)
				])
			])
		]);
	},

	render: function(initialStatus) {
		var self = this;
		var state = initialStatus || {};
		var cfg = state.config || {};
		var form = Object.assign({}, cfg.uplink || {});
		form.lan_ports = Array.isArray(form.lan_ports) ? form.lan_ports.slice() : [];
		form.l3_password = '';
		form.l3_password_clear = false;
		form.auth_pass = '';
		form.auth_pass_clear = false;
		var opt60Preview = null;

		var kpiHost = E('div');
		var topoHost = E('div');
		var formHost = E('div');
		var dhcpHost = E('div');
		var teleHost = E('div');
		var bannerHost = E('div');
		var busy = false;

		function refreshLiveContainers(st) {
			state = st;
			dom.content(kpiHost, self.buildKpiStrip(st));
			dom.content(topoHost, self.buildTopology(form, st));
			var dhcpCard = self.buildDhcpCard(st);
			dom.content(dhcpHost, dhcpCard ? [ dhcpCard ] : []);
			dom.content(teleHost, self.buildTelemetryTable(st));

			var banners = [];
			var curEnv = (st.config && st.config.env) || {};
			if (curEnv.wan_mcast_drop && form.mode !== 'off') {
				banners.push(E('div', { 'class': 'ri-banner is-warn' }, [
					E('div', { 'class': 'ri-banner-body' }, [
						E('div', { 'class': 'ri-banner-title' }, _('检测到 QoS v2 空闲组播丢弃（CLS 111）')),
						E('div', {}, _('应用 IPTV v2 将自动关闭 QoS v2 的 WAN 空闲组播丢弃，使 IPTV 组播流可正常进入。'))
					])
				]));
			}
			if (curEnv.v1_present && form.mode === 'off') {
				banners.push(E('div', { 'class': 'ri-banner is-info' }, [
					E('div', { 'class': 'ri-banner-body' }, [
						E('div', { 'class': 'ri-banner-title' }, _('检测到已有 IPTV v1 配置')),
						E('div', {}, _('您的路由器已在 pon.iptv 中配置 IPTV v1。点击上方“从 IPTV v1 导入”即可一键迁移设置。'))
					])
				]));
			}
			dom.content(bannerHost, banners);
		}

		function renderForm() {
			var availPorts = (state.config && state.config.env && state.config.env.available_lan_ports) || ['lan1', 'lan2', 'lan3', 'lan4'];
			var wanVid = state.config && state.config.env ? state.config.env.wan_vid : null;
			var mode = form.mode || 'off';

			var modeCards = MODES.map(function(m) {
				var sel = (mode === m.id);
				return E('button', {
					'type': 'button',
					'class': 'ri-mode-card' + (sel ? ' is-selected' : ''),
					'click': function() {
						form.mode = m.id;
						renderForm();
						dom.content(topoHost, self.buildTopology(form, state));
					}
				}, [
					E('div', { 'class': 'ri-mode-head' }, [
						E('span', { 'class': 'ri-mode-title' }, m.title),
						E('span', { 'class': 'ri-pill ' + (m.id === 'l3_fusion' ? 'is-accent' : (sel ? 'is-good' : '')) }, m.badge)
					]),
					E('span', { 'class': 'ri-mode-desc' }, m.desc)
				]);
			});

			var presetBar = E('div', { 'class': 'ri-presets' }, [
				E('span', { 'class': 'ri-presets-label' }, _('运营商快速预设') + ':')
			].concat(ISP_PRESETS.map(function(p) {
				return E('button', {
					'type': 'button',
					'class': 'ri-btn ri-btn-sm ri-btn-ghost',
					'click': function() {
						Object.assign(form, p.apply);
						opt60Preview = null;
						renderForm();
						dom.content(topoHost, self.buildTopology(form, state));
						ui.addNotification(null, E('p', _('预设已加载；请检查 VLAN ID 并点击“应用配置”。')), 'info');
					}
				}, p.label);
			})));

			var fields = [];
			if (mode !== 'off') {
				fields.push(E('div', { 'class': 'ri-check-row' }, [
					E('label', { 'class': 'ri-check-label' }, [
						E('input', {
							'type': 'checkbox',
							'checked': form.upstream_tagged ? 'checked' : null,
							'change': function(ev) {
								form.upstream_tagged = ev.target.checked;
								renderForm();
								dom.content(topoHost, self.buildTopology(form, state));
							}
						}),
						E('span', {}, _('上行 PON 802.1Q VLAN 标签'))
					]),
					E('label', { 'class': 'ri-check-label' }, [
						E('input', {
							'type': 'checkbox',
							'checked': form.mcast_hw ? 'checked' : null,
							'change': function(ev) { form.mcast_hw = ev.target.checked; }
						}),
						E('span', {}, _('RTL9617C ASIC 硬件组播（mcast_hw=1）'))
					]),
					E('label', { 'class': 'ri-check-label' }, [
						E('input', {
							'type': 'checkbox',
							'checked': form.igmp_snooping ? 'checked' : null,
							'change': function(ev) { form.igmp_snooping = ev.target.checked; }
						}),
						E('span', {}, _('IGMP 窥探'))
					]),
					mode === 'l3_fusion'
						? E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': form.l3_omcproxy ? 'checked' : null,
								'change': function(ev) {
									form.l3_omcproxy = ev.target.checked;
									dom.content(topoHost, self.buildTopology(form, state));
								}
							}),
							E('span', {}, _('启用 L3 ASIC 组播代理（omcproxy）'))
						])
						: E('label', { 'class': 'ri-check-label' }, [
							E('input', {
								'type': 'checkbox',
								'checked': form.multicast_querier ? 'checked' : null,
								'change': function(ev) { form.multicast_querier = ev.target.checked; }
							}),
							E('span', {}, _('桥接组播查询器'))
						])
				]));

				var upGrid = [];
				if (form.upstream_tagged) {
					upGrid.push(E('div', { 'class': 'ri-field' }, [
						E('label', {}, _('上行 IPTV VLAN ID（1-4094）')),
						E('input', {
							'type': 'number', 'min': '1', 'max': '4094',
							'value': form.upstream_vid || '',
							'placeholder': '43 / 45 / 3964',
							'input': function(ev) {
								form.upstream_vid = ev.target.value;
								dom.content(topoHost, self.buildTopology(form, state));
							}
						}),
						E('span', { 'class': 'ri-help' }, wanVid ? (_('L2 模式下必须与互联网 WAN VLAN 不同；L3 融合可与 PPPoE WAN VLAN 相同') + ' (' + wanVid + ')') : _('pon0 上的运营商 IPTV VLAN'))
					]));
				}
				upGrid.push(E('div', { 'class': 'ri-field' }, [
					E('label', {}, _('独立组播 VLAN（可选双 VLAN）')),
					E('input', {
						'type': 'number', 'min': '1', 'max': '4094',
						'value': form.mcast_vid || '',
						'placeholder': _('单 VLAN 时留空（例如 51）'),
						'input': function(ev) {
							var hadMcast = !!(form.mcast_vid && String(form.mcast_vid).trim());
							form.mcast_vid = ev.target.value;
							var hasMcast = !!(form.mcast_vid && String(form.mcast_vid).trim());
							if (hadMcast !== hasMcast) renderForm();
							dom.content(topoHost, self.buildTopology(form, state));
						}
					}),
					E('span', { 'class': 'ri-help' }, _('当运营商在一个 VLAN 上发送 IGMP/认证、在另一个 VLAN 上发送 RTP 组播时使用。'))
				]));
				upGrid.push(E('div', { 'class': 'ri-field' }, [
					E('label', {}, _('上行 802.1p 优先级（PCP 0-7）')),
					E('input', {
						'type': 'number', 'min': '0', 'max': '7',
						'value': form.upstream_pcp || '',
						'placeholder': _('可选（例如 4）'),
						'input': function(ev) { form.upstream_pcp = ev.target.value; }
					}),
					E('span', { 'class': 'ri-help' }, _('上行 IPTV VLAN 帧上的可选 QoS 优先级标记。'))
				]));
				if (form.mcast_vid && String(form.mcast_vid).trim() !== '') {
					upGrid.push(E('div', { 'class': 'ri-field' }, [
						E('label', {}, _('组播 VLAN 802.1p 优先级（PCP 0-7）')),
						E('input', {
							'type': 'number', 'min': '0', 'max': '7',
							'value': form.mcast_pcp || '',
							'placeholder': _('可选（例如 4）'),
							'input': function(ev) { form.mcast_pcp = ev.target.value; }
						})
					]));
					if (mode === 'l3_fusion') {
						upGrid.push(E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('组播 VLAN 静态 IPv4（可选）')),
							E('input', {
								'type': 'text',
								'value': form.mcast_ipaddr || '',
								'placeholder': _('留空表示 proto none（或例如 10.254.254.6/30）'),
								'input': function(ev) { form.mcast_ipaddr = ev.target.value; }
							})
						]));
					}
				}
				fields.push(E('div', { 'class': 'ri-form-grid' }, upGrid));

				if (mode === 'dedicated' || mode === 'single_line') {
					var portChips = availPorts.map(function(p) {
						var active = form.lan_ports.indexOf(p) >= 0;
						return E('button', {
							'type': 'button',
							'class': 'ri-port-chip' + (active ? ' is-on' : ''),
							'click': function() {
								var idx = form.lan_ports.indexOf(p);
								if (idx >= 0) form.lan_ports.splice(idx, 1);
								else form.lan_ports.push(p);
								renderForm();
								dom.content(topoHost, self.buildTopology(form, state));
							}
						}, [
							E('span', {}, active ? '✓' : '+'),
							E('span', {}, p.toUpperCase())
						]);
					});
					fields.push(E('div', { 'class': 'ri-field', 'style': 'margin-bottom:14px' }, [
						E('label', {}, mode === 'dedicated' ? _('选择专用机顶盒 LAN 口') : _('选择单线主干 LAN 口')),
						E('div', { 'class': 'ri-port-chips' }, portChips),
						E('span', { 'class': 'ri-help' }, mode === 'dedicated'
							? _('所选端口会从 br-lan 移入 br-iptv（至少一个端口保留在 br-lan）。')
							: _('所选端口保留在 br-lan 用于互联网，同时承载带标签的 IPTV VLAN。'))
					]));
				}

				if (mode === 'single_line') {
					fields.push(E('div', { 'class': 'ri-form-grid' }, [
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('下单线 VLAN ID（1-4094）')),
							E('input', {
								'type': 'number', 'min': '1', 'max': '4094',
								'value': form.downstream_vid || '',
								'placeholder': '43',
								'input': function(ev) {
									form.downstream_vid = ev.target.value;
									dom.content(topoHost, self.buildTopology(form, state));
								}
							})
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('下行 802.1p 优先级（0-7）')),
							E('input', {
								'type': 'number', 'min': '0', 'max': '7',
								'value': form.downstream_pcp || '',
								'placeholder': _('可选'),
								'input': function(ev) { form.downstream_pcp = ev.target.value; }
							})
						])
					]));
				}

				if (mode === 'l3_fusion') {
					var l3Grid = [
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('L3 上行认证协议')),
							E('select', {
								'change': function(ev) {
									form.l3_proto = ev.target.value;
									renderForm();
									dom.content(topoHost, self.buildTopology(form, state));
								}
							}, [
								E('option', { 'value': 'static', 'selected': form.l3_proto === 'static' ? 'selected' : null }, _('静态 IPv4（虚拟 / 运营商静态）')),
								E('option', { 'value': 'dhcp', 'selected': form.l3_proto === 'dhcp' ? 'selected' : null }, _('DHCP（电信/联通 Option 60 / 61 / 121）')),
								E('option', { 'value': 'pppoe', 'selected': form.l3_proto === 'pppoe' ? 'selected' : null }, _('PPPoE'))
							])
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('IGMP 查询/重新加入间隔（秒）')),
							E('input', {
								'type': 'number', 'min': '11', 'max': '31744',
								'value': form.l3_query_interval || '30',
								'input': function(ev) { form.l3_query_interval = ev.target.value; }
							}),
							E('span', { 'class': 'ri-help' }, _('推荐 30 秒，防止运营商组播超时断开。'))
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('克隆机顶盒 MAC 地址（可选）')),
							E('input', {
								'type': 'text',
								'value': form.macaddr || '',
								'placeholder': 'aa:bb:cc:dd:ee:ff',
								'input': function(ev) { form.macaddr = ev.target.value.trim(); }
							}),
							E('span', { 'class': 'ri-help' }, _('当运营商将 DHCP/FCC 绑定 MAC 时，在 IPTV VLAN 上克隆机顶盒 MAC。'))
						]),
						E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('隔离路由表 ID（ip4table）')),
							E('input', {
								'type': 'number', 'min': '1', 'max': '252',
								'value': String(form.ip4table || 108),
								'input': function(ev) {
									form.ip4table = Number(ev.target.value) || 108;
									dom.content(topoHost, self.buildTopology(form, state));
								}
							}),
							E('span', { 'class': 'ri-help' }, _('默认 108；防止 IPTV 默认路由与主 WAN 或 TUN 冲突。'))
						])
					];

					if (form.l3_proto === 'static') {
						l3Grid.push(E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('静态 IPv4 CIDR 地址')),
							E('input', {
								'type': 'text',
								'value': form.l3_ipaddr || '10.254.254.2/30',
								'placeholder': '10.254.254.2/30',
								'input': function(ev) { form.l3_ipaddr = ev.target.value; }
							})
						]));
						l3Grid.push(E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('静态 IPv4 网关（可选）')),
							E('input', {
								'type': 'text',
								'value': form.l3_gateway || '',
								'placeholder': _('可选网关（隔离至 ip4table）'),
								'input': function(ev) { form.l3_gateway = ev.target.value.trim(); }
							})
						]));
					} else if (form.l3_proto === 'pppoe') {
						l3Grid.push(E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('PPPoE 用户名')),
							E('input', {
								'type': 'text',
								'value': form.l3_username || '',
								'input': function(ev) { form.l3_username = ev.target.value; }
							})
						]));
						l3Grid.push(E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('PPPoE 密码')),
							E('input', {
								'type': 'password',
								'value': form.l3_password || '',
								'placeholder': form.l3_password_set ? _('已保存（留空表示保留）') : '',
								'input': function(ev) { form.l3_password = ev.target.value; }
							})
						]));
					}

					fields.push(E('div', { 'class': 'ri-form-grid' }, l3Grid));

					if (form.l3_proto === 'dhcp') {
						var authType = form.auth_type || 'none';
						var authAlgo = form.auth_algo || 'plain';
						var optGrid = [
							E('div', { 'class': 'ri-field' }, [
								E('label', {}, _('Option 60 认证模式')),
								E('select', {
									'change': function(ev) {
										form.auth_type = ev.target.value;
										opt60Preview = null;
										renderForm();
										dom.content(topoHost, self.buildTopology(form, state));
									}
								}, [
									E('option', { 'value': 'none', 'selected': authType === 'none' ? 'selected' : null }, _('无（标准 DHCP）')),
									E('option', { 'value': 'ascii', 'selected': authType === 'ascii' ? 'selected' : null }, _('ASCII 厂商 ID（如 CTCIPTV / CUIPTV）')),
									E('option', { 'value': 'hex', 'selected': authType === 'hex' ? 'selected' : null }, _('原始十六进制载荷（0x3c）')),
									E('option', { 'value': 'auth', 'selected': authType === 'auth' ? 'selected' : null }, _('账户认证模板（明文 / MD5 / TLV）'))
								])
							]),
							E('div', { 'class': 'ri-field' }, [
								E('label', {}, _('DHCP Option 12 主机名')),
								E('input', {
									'type': 'text',
									'value': form.l3_hostname || '',
									'placeholder': _('可选机顶盒主机名'),
									'input': function(ev) { form.l3_hostname = ev.target.value; }
								})
							])
						];

						if (authType === 'ascii') {
							optGrid.push(E('div', { 'class': 'ri-field' }, [
								E('label', {}, _('DHCP Option 60 厂商 ID')),
								E('input', {
									'type': 'text',
									'value': form.l3_vendorid || '',
									'placeholder': 'CTCIPTV / CUIPTV / IPTV_STB',
									'input': function(ev) { form.l3_vendorid = ev.target.value; }
								})
							]));
						} else if (authType === 'hex') {
							optGrid.push(E('div', { 'class': 'ri-field' }, [
								E('label', {}, _('Option 60 十六进制字节（0x3c）')),
								E('input', {
									'type': 'text',
									'value': form.opt60_hex || '',
									'placeholder': '0x3c:43544349505456...',
									'input': function(ev) { form.opt60_hex = ev.target.value; }
								}),
								E('span', { 'class': 'ri-help' }, _('接受原始十六进制字节，可带 0x3c: 前缀或冒号分隔符。'))
							]));
						} else if (authType === 'auth') {
							optGrid.push(E('div', { 'class': 'ri-field' }, [
								E('label', {}, _('Option 60 认证算法')),
								E('select', {
									'change': function(ev) {
										form.auth_algo = ev.target.value;
										opt60Preview = null;
										renderForm();
									}
								}, [
									E('option', { 'value': 'plain', 'selected': authAlgo === 'plain' ? 'selected' : null }, _('模板明文')),
									E('option', { 'value': 'md5_pass', 'selected': authAlgo === 'md5_pass' ? 'selected' : null }, _('模板 MD5(pass)')),
									E('option', { 'value': 'md5_user_pass', 'selected': authAlgo === 'md5_user_pass' ? 'selected' : null }, _('模板 MD5(user+pass)')),
									E('option', { 'value': 'tlv_plain', 'selected': authAlgo === 'tlv_plain' ? 'selected' : null }, _('二进制 TLV（厂商 + 用户 + 密码）')),
									E('option', { 'value': 'tlv_md5', 'selected': authAlgo === 'tlv_md5' ? 'selected' : null }, _('二进制 TLV（厂商 + 用户 + MD5(用户+密码)）'))
								])
							]));
							optGrid.push(E('div', { 'class': 'ri-field' }, [
								E('label', {}, _('认证厂商前缀')),
								E('input', {
									'type': 'text',
									'value': form.auth_vendor || 'CTCIPTV',
									'placeholder': 'CTCIPTV',
									'input': function(ev) { form.auth_vendor = ev.target.value; }
								})
							]));
							optGrid.push(E('div', { 'class': 'ri-field' }, [
								E('label', {}, _('IPTV 认证账户/用户')),
								E('input', {
									'type': 'text',
									'value': form.auth_user || '',
									'placeholder': _('运营商 IPTV 用户名'),
									'input': function(ev) { form.auth_user = ev.target.value; }
								})
							]));
							optGrid.push(E('div', { 'class': 'ri-field' }, [
								E('label', {}, _('IPTV 认证密码')),
								E('input', {
									'type': 'password',
									'value': form.auth_pass || '',
									'placeholder': form.auth_pass_set ? _('已保存（留空表示保留）') : '',
									'input': function(ev) { form.auth_pass = ev.target.value; form.auth_pass_clear = false; }
								})
							]));
							if (authAlgo !== 'tlv_plain' && authAlgo !== 'tlv_md5') {
								optGrid.push(E('div', { 'class': 'ri-field' }, [
									E('label', {}, _('认证载荷模板')),
									E('input', {
										'type': 'text',
										'value': form.auth_template || '{vendor}|{user}|{pass}',
										'placeholder': '{vendor}|{user}|{pass}',
										'input': function(ev) { form.auth_template = ev.target.value; }
									}),
									E('span', { 'class': 'ri-help' }, _('占位符：{vendor} {user} {pass} {md5_pass} {md5_user_pass} {md5_colon} {mac} {mac_raw} {ts}'))
								]));
							}
						}

						optGrid.push(E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('Option 61 客户端 ID（可选十六进制或文本）')),
							E('input', {
								'type': 'text',
								'value': form.clientid || '',
								'placeholder': _('留空或输入十六进制/文本'),
								'input': function(ev) { form.clientid = ev.target.value; }
							})
						]));
						optGrid.push(E('div', { 'class': 'ri-field' }, [
							E('label', {}, _('DHCP 请求选项（Option 55 / reqopts）')),
							E('input', {
								'type': 'text',
								'value': form.reqopts || '1 3 6 15 28 33 121 249',
								'placeholder': '1 3 6 15 28 33 121 249',
								'input': function(ev) { form.reqopts = ev.target.value; }
							}),
							E('span', { 'class': 'ri-help' }, _('包含 121（RFC 3442）和 249（MS 无类路由），用于电信/联通 IPTV。'))
						]));

						var subNodes = [
							E('div', { 'class': 'ri-subpanel-head' }, [
								E('span', { 'class': 'ri-subpanel-title' }, _('电信 / 联通 DHCP Option 60 / 61 / 121 认证与路由')),
								E('button', {
									'type': 'button',
									'class': 'ri-btn ri-btn-sm ri-btn-ghost',
									'click': function() {
										iptv.callPreviewOpt60(form).then(function(r) {
											opt60Preview = r || { ok: false, error: _('预览失败') };
											renderForm();
										}, function(err) {
											opt60Preview = { ok: false, error: String(err && err.message || err) };
											renderForm();
										});
									}
								}, _('预览 Option 60 十六进制'))
							]),
							E('div', { 'class': 'ri-form-grid' }, optGrid),
							E('div', { 'class': 'ri-check-row', 'style': 'margin-bottom:0' }, [
								E('label', { 'class': 'ri-check-label' }, [
									E('input', {
										'type': 'checkbox',
										'checked': form.sync_opt121_main ? 'checked' : null,
										'change': function(ev) { form.sync_opt121_main = ev.target.checked; }
									}),
									E('span', {}, _('同步 Option 121/249 路由到主表（LAN EPG / 认证 / FCC）'))
								]),
								E('label', { 'class': 'ri-check-label' }, [
									E('input', {
										'type': 'checkbox',
										'checked': form.clientid_clone_mac ? 'checked' : null,
										'change': function(ev) { form.clientid_clone_mac = ev.target.checked; }
									}),
									E('span', {}, _('根据 MAC 自动生成 Option 61（01+MAC）'))
								]),
								E('label', { 'class': 'ri-check-label' }, [
									E('input', {
										'type': 'checkbox',
										'checked': form.strict_reqopts ? 'checked' : null,
										'change': function(ev) { form.strict_reqopts = ev.target.checked; }
									}),
									E('span', {}, _('仅严格的请求选项（defaultreqopts=0）'))
								])
							])
						];

						if (opt60Preview) {
							if (opt60Preview.ok) {
								var hexStr = opt60Preview.hex ? ('0x3c:' + opt60Preview.hex) : _('（空 — Option 60 已禁用）');
								subNodes.push(E('div', { 'class': 'ri-url-box', 'style': 'margin-top:12px' }, [
									E('span', {}, hexStr + (opt60Preview.text ? ('  [' + opt60Preview.text + ']') : '')),
									opt60Preview.hex ? E('button', {
										'type': 'button',
										'class': 'ri-btn ri-btn-sm ri-btn-primary',
										'click': function() { iptv.copyText('0x3c:' + opt60Preview.hex, _('Option 60 十六进制已复制')); }
									}, _('复制十六进制')) : E('span')
								]));
							} else {
								subNodes.push(E('div', { 'class': 'ri-banner is-warn', 'style': 'margin-top:12px;margin-bottom:0' }, [
									E('div', { 'class': 'ri-banner-body' }, opt60Preview.error || _('无效的 Option 60 设置'))
								]));
							}
						}

						fields.push(E('div', { 'class': 'ri-subpanel' }, subNodes));
					}
				}
			}

			var applyBtn = E('button', {
				'type': 'button',
				'class': 'ri-btn ri-btn-primary',
				'disabled': busy ? 'disabled' : null,
				'click': function() {
					busy = true;
					renderForm();
					iptv.callApply(form, {}, {}).then(function(res) {
						busy = false;
						if (res && res.ok) {
							ui.addNotification(null, E('p', _('IPTV v2 上行与拓扑配置应用成功。')), 'info');
							if (res.warnings && res.warnings.length) {
								res.warnings.forEach(function(w) {
									ui.addNotification(null, E('p', w), 'warning');
								});
							}
							return iptv.callStatus().then(function(st) {
								Object.assign(form, (st.config && st.config.uplink) || {});
								form.l3_password = '';
								form.auth_pass = '';
								form.auth_pass_clear = false;
								refreshLiveContainers(st);
								renderForm();
							});
						} else {
							ui.addNotification(null, E('p', (res && res.error) || _('应用 IPTV 配置失败。')), 'danger');
							renderForm();
						}
					}, function(err) {
						busy = false;
						ui.addNotification(null, E('p', String(err && err.message || err)), 'danger');
						renderForm();
					});
				}
			}, busy ? _('应用中...') : _('应用配置'));

			dom.content(formHost, [
				E('div', { 'class': 'ri-card' }, [
					E('div', { 'class': 'ri-card-head' }, [
						E('div', {}, [
							E('h3', { 'class': 'ri-card-title' }, _('拓扑与上行向导')),
							E('p', { 'class': 'ri-card-desc' }, _('选择光猫处理运营商 IPTV VLAN 的方式。在一体化 L3 融合模式下，请在后续标签页配置 HTTP 单播代理和 PE 0-CPU M2U。'))
						])
					]),
					E('div', { 'class': 'ri-mode-grid' }, modeCards),
					presetBar
				].concat(fields).concat([
					E('div', { 'class': 'ri-footer' }, [
						E('span', { 'class': 'ri-help' }, _('所有设置与 RTL9617C 硬件组播（mcast_hw）及 IPTV v1 保持同步。')),
						E('div', { 'class': 'ri-actions' }, [ applyBtn ])
					])
				]))
			]);
		}

		refreshLiveContainers(state);
		renderForm();

		poll.add(function() {
			return iptv.callStatus().then(function(st) {
				if (st && st.config)
					refreshLiveContainers(st);
			}).catch(function() {});
		}, 5);

		return E('div', { 'class': 'rtliptv' }, [
			E('div', { 'class': 'ri-header' }, [
				E('div', {}, [
					E('div', { 'class': 'ri-eyebrow' }, 'RTL9617C · IPTV v2 Fusion'),
					E('h2', {}, _('IPTV v2 硬件融合控制台')),
					E('p', { 'class': 'ri-subtitle' }, _('集电信/联通 Option 60/121 认证与隔离路由、L2/L3 ASIC 硬件组播、内置 MSD/FCC HTTP 单播代理和 Taroko PE 0% ARM CPU 硬件 M2U 于一体。'))
				]),
				E('div', { 'class': 'ri-actions' }, [
					E('button', {
						'type': 'button',
						'class': 'ri-btn ri-btn-ghost',
						'click': function() {
							iptv.callImportV1().then(function(res) {
								if (res && res.ok) {
									ui.addNotification(null, E('p', _('已导入 IPTV v1 设置；请检查并点击“应用配置”。')), 'info');
									return iptv.callStatus().then(function(st) {
										Object.assign(form, (st.config && st.config.uplink) || {});
										refreshLiveContainers(st);
										renderForm();
									});
								} else {
									ui.addNotification(null, E('p', (res && res.error) || _('未找到 IPTV v1 配置。')), 'warning');
								}
							}, function(err) {
								ui.addNotification(null, E('p', String(err && err.message || err)), 'danger');
							});
						}
					}, _('从 IPTV v1 导入')),
					E('button', {
						'type': 'button',
						'class': 'ri-btn ri-btn-danger',
						'click': function() {
							iptv.callDisableAll().then(function(res) {
								if (res && res.ok) {
									ui.addNotification(null, E('p', _('IPTV v2 服务已禁用，LAN 口已恢复。')), 'info');
									return iptv.callStatus().then(function(st) {
										Object.assign(form, (st.config && st.config.uplink) || {});
										refreshLiveContainers(st);
										renderForm();
									});
								}
							});
						}
					}, _('全部禁用'))
				])
			]),
			bannerHost,
			kpiHost,
			E('div', { 'class': 'ri-card' }, [
				E('div', { 'class': 'ri-card-head' }, [
					E('div', {}, [
						E('h3', { 'class': 'ri-card-title' }, _('实时数据面架构')),
						E('p', { 'class': 'ri-card-desc' }, _('活动 PON 上行及硬件/软件组播转单播通道的可视化概览。'))
					])
				]),
				topoHost
			]),
			formHost,
			dhcpHost,
			teleHost
		]);
	}
});
