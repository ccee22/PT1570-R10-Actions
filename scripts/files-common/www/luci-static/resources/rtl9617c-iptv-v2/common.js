'use strict';
'require baseclass';
'require rpc';
'require ui';

var callStatus = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'status'
});

var callGetNeighbors = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'get_neighbors'
});

var callExportM3u = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'export_m3u',
	params: [ 'mode' ]
});

var callPreviewOpt60 = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'preview_opt60',
	params: [ 'uplink' ]
});

var callApply = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'apply',
	params: [ 'uplink', 'http_proxy', 'hw_m2u' ],
	reject: true
});

var callSaveProxy = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'save_proxy',
	params: [ 'http_proxy' ],
	reject: true
});

var callSaveM2uConfig = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'save_m2u_config',
	params: [ 'hw_m2u' ],
	reject: true
});

var callSaveM2uRule = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'save_m2u_rule',
	params: [ 'rule' ],
	reject: true
});

var callDeleteM2uRule = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'delete_m2u_rule',
	params: [ 'id' ],
	reject: true
});

var callSaveChannel = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'save_channel',
	params: [ 'channel' ],
	reject: true
});

var callDeleteChannel = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'delete_channel',
	params: [ 'id' ],
	reject: true
});

var callImportV1 = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'import_v1',
	reject: true
});

var callDisableAll = rpc.declare({
	object: 'luci.rtl9617c-iptv-v2',
	method: 'disable_all',
	reject: true
});

function ensureCss() {
	if (document.getElementById('rtl9617c-iptv-v2-css'))
		return;
	var link = document.createElement('link');
	link.id = 'rtl9617c-iptv-v2-css';
	link.rel = 'stylesheet';
	link.href = L.resource('rtl9617c-iptv-v2/iptv-v2.css') + '?v=20261208c';
	document.head.appendChild(link);
}

function fmtBytes(n) {
	var v = Number(n) || 0;
	if (v < 1024)
		return v + ' B';
	if (v < 1048576)
		return (v / 1024).toFixed(1) + ' KiB';
	if (v < 1073741824)
		return (v / 1048576).toFixed(2) + ' MiB';
	return (v / 1073741824).toFixed(2) + ' GiB';
}

function fmtCount(n) {
	var v = Number(n) || 0;
	if (v >= 1000000000)
		return (v / 1000000000).toFixed(2) + 'G';
	if (v >= 1000000)
		return (v / 1000000).toFixed(2) + 'M';
	if (v >= 1000)
		return (v / 1000).toFixed(1) + 'K';
	return String(v);
}

function fmtMbps(kbps) {
	var v = Number(kbps) || 0;
	if (v >= 1000)
		return (v / 1000).toFixed(2) + ' Mbps';
	return v + ' kbps';
}

function fmtDuration(sec) {
	var s = Math.max(0, Math.floor(Number(sec) || 0));
	var h = Math.floor(s / 3600);
	var m = Math.floor((s % 3600) / 60);
	var r = s % 60;
	if (h > 0)
		return h + 'h ' + m + 'm';
	if (m > 0)
		return m + 'm ' + r + 's';
	return r + 's';
}

function copyText(text, label) {
	if (!text)
		return;
	if (navigator.clipboard && navigator.clipboard.writeText) {
		navigator.clipboard.writeText(text).then(function() {
			ui.addNotification(null, E('p', label || _('已复制到剪贴板')), 'info');
		}, function() {
			fallbackCopy(text, label);
		});
	} else {
		fallbackCopy(text, label);
	}
}

function fallbackCopy(text, label) {
	var ta = document.createElement('textarea');
	ta.value = text;
	ta.style.position = 'fixed';
	ta.style.opacity = '0';
	document.body.appendChild(ta);
	ta.select();
	try {
		document.execCommand('copy');
		ui.addNotification(null, E('p', label || _('已复制到剪贴板')), 'info');
	} catch (e) {
		ui.addNotification(null, E('p', _('复制失败，请手动复制。')), 'warning');
	}
	document.body.removeChild(ta);
}

function downloadText(filename, content) {
	var blob = new Blob([content], { type: 'audio/x-mpegurl;charset=utf-8' });
	var url = URL.createObjectURL(blob);
	var a = document.createElement('a');
	a.href = url;
	a.download = filename;
	document.body.appendChild(a);
	a.click();
	document.body.removeChild(a);
	setTimeout(function() { URL.revokeObjectURL(url); }, 1000);
}

function buildProxyUrl(host, port, proto, groupIp, groupPort, backend, token, fccSrv) {
	var h = host || '192.168.1.1';
	var p = Number(port) || 5140;
	var sch = (proto === 'udp') ? 'udp' : 'rtp';
	var pfx = (backend === 'msd_lite') ? '/udp' : ('/' + sch);
	var u = 'http://' + h + ':' + p + pfx + '/' + groupIp + ':' + groupPort;
	var qs = [];
	var fcc = (fccSrv || '').trim();
	if (fcc && (backend === 'rtl9617c_msd' || backend === 'rtp2httpd'))
		qs.push('fcc=' + fcc);
	if (token && (backend === 'rtp2httpd' || backend === 'rtl9617c_msd'))
		qs.push((backend === 'rtl9617c_msd' ? 'token=' : 'r2h-token=') + encodeURIComponent(token));
	if (qs.length)
		u += '?' + qs.join('&');
	return u;
}

function ldpidLabel(ldpid, portMap) {
	var n = Number(ldpid);
	if (n === 25)
		return 'L3FE Auto (0x19)';
	if (portMap && typeof portMap === 'object') {
		var keys = Object.keys(portMap).sort();
		for (var i = 0; i < keys.length; i++) {
			if (Number(portMap[keys[i]]) === n)
				return keys[i] + ' (LDPID ' + n + ')';
		}
	}
	if (n === 6)
		return '2.5G LAN (LDPID 6)';
	if (n >= 0 && n <= 3)
		return 'lan' + (n + 1) + ' (LDPID ' + n + ')';
	return 'LDPID ' + n;
}

return baseclass.extend({
	callStatus: callStatus,
	callGetNeighbors: callGetNeighbors,
	callExportM3u: callExportM3u,
	callPreviewOpt60: callPreviewOpt60,
	callApply: callApply,
	callSaveProxy: callSaveProxy,
	callSaveM2uConfig: callSaveM2uConfig,
	callSaveM2uRule: callSaveM2uRule,
	callDeleteM2uRule: callDeleteM2uRule,
	callSaveChannel: callSaveChannel,
	callDeleteChannel: callDeleteChannel,
	callImportV1: callImportV1,
	callDisableAll: callDisableAll,
	ensureCss: ensureCss,
	fmtBytes: fmtBytes,
	fmtCount: fmtCount,
	fmtMbps: fmtMbps,
	fmtDuration: fmtDuration,
	copyText: copyText,
	downloadText: downloadText,
	buildProxyUrl: buildProxyUrl,
	ldpidLabel: ldpidLabel
});
