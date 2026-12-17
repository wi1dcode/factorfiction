// Minimal standalone runtime for the *.dc.html style mockups.
// Supports: <helmet>, {{dotted.path}} holes, <sc-for>, <sc-if>, onX="{{fn}}" handlers,
// and a `class Component extends DCLogic` script with state/setState/renderVals.
(function () {
  var hide = document.createElement('style');
  hide.textContent = 'x-dc{display:none!important}';
  document.head.appendChild(hide);

  function DCLogic(props) { this.props = props || {}; this.state = {}; }
  DCLogic.prototype.setState = function (patch) {
    var next = typeof patch === 'function' ? patch(this.state) : patch;
    this.state = Object.assign({}, this.state, next);
    if (this.__render) this.__render();
  };
  DCLogic.prototype.renderVals = function () { return {}; };

  var HOLE = /\{\{([^}]*)\}\}/g;

  function lookup(expr, scopes) {
    expr = expr.trim();
    if (expr === 'true') return true;
    if (expr === 'false') return false;
    if (expr === 'null') return null;
    if (/^-?\d+(\.\d+)?$/.test(expr)) return Number(expr);
    var parts = expr.split('.');
    for (var i = scopes.length - 1; i >= 0; i--) {
      if (scopes[i] && Object.prototype.hasOwnProperty.call(scopes[i], parts[0])) {
        var v = scopes[i];
        for (var j = 0; j < parts.length; j++) v = v == null ? undefined : v[parts[j]];
        return v;
      }
    }
    return undefined;
  }

  function single(str) {
    var m = /^\s*\{\{([^}]*)\}\}\s*$/.exec(str);
    return m ? m[1] : null;
  }

  function fill(str, scopes) {
    return str.replace(HOLE, function (_, e) {
      var v = lookup(e, scopes);
      return v == null ? '' : String(v);
    });
  }

  function processChildren(parent, scopes) {
    Array.prototype.slice.call(parent.childNodes).forEach(function (n) { processNode(n, scopes); });
  }

  function processNode(node, scopes) {
    if (node.nodeType === 3) {
      if (node.nodeValue.indexOf('{{') >= 0) node.nodeValue = fill(node.nodeValue, scopes);
      return;
    }
    if (node.nodeType !== 1) return;
    var tag = node.localName;

    if (tag === 'sc-for') {
      var listExpr = single(node.getAttribute('list') || '');
      var list = listExpr ? lookup(listExpr, scopes) : [];
      var as = node.getAttribute('as') || 'item';
      var frag = document.createDocumentFragment();
      (list || []).forEach(function (item, idx) {
        var local = {}; local[as] = item; local.index = idx;
        var holder = document.createElement('div');
        Array.prototype.forEach.call(node.childNodes, function (c) { holder.appendChild(c.cloneNode(true)); });
        processChildren(holder, scopes.concat([local]));
        while (holder.firstChild) frag.appendChild(holder.firstChild);
      });
      node.parentNode.replaceChild(frag, node);
      return;
    }

    if (tag === 'sc-if') {
      var vExpr = single(node.getAttribute('value') || '');
      var ok = vExpr ? lookup(vExpr, scopes) : false;
      if (!ok) { node.parentNode.removeChild(node); return; }
      processChildren(node, scopes);
      var f = document.createDocumentFragment();
      while (node.firstChild) f.appendChild(node.firstChild);
      node.parentNode.replaceChild(f, node);
      return;
    }

    Array.prototype.slice.call(node.attributes).forEach(function (a) {
      var name = a.name;
      if (name.indexOf('hint-') === 0) { node.removeAttribute(name); return; }
      if (a.value.indexOf('{{') < 0) return;
      if (/^on[a-z]/i.test(name)) {
        var fnExpr = single(a.value);
        var fn = fnExpr ? lookup(fnExpr, scopes) : null;
        node.removeAttribute(name);
        if (typeof fn === 'function') node.addEventListener(name.slice(2).toLowerCase(), fn);
        return;
      }
      node.setAttribute(name, fill(a.value, scopes));
    });
    processChildren(node, scopes);
  }

  function boot() {
    var src = document.querySelector('x-dc');
    if (!src) return;
    var helmet = src.querySelector('helmet');
    if (helmet) {
      Array.prototype.slice.call(helmet.childNodes).forEach(function (c) { document.head.appendChild(c); });
      helmet.parentNode.removeChild(helmet);
    }
    var tpl = document.createElement('template');
    tpl.innerHTML = src.innerHTML;
    src.parentNode.removeChild(src);

    var Comp = DCLogic;
    var script = document.querySelector('script[type="text/x-dc"]');
    if (script) {
      try { Comp = new Function('DCLogic', script.textContent + '\n;return Component;')(DCLogic); }
      catch (e) { console.error('Component script failed', e); }
    }
    var inst = new Comp({});
    var root = document.createElement('div');
    document.body.appendChild(root);
    inst.__render = function () {
      var vals = inst.renderVals() || {};
      var clone = tpl.content.cloneNode(true);
      var holder = document.createElement('div');
      holder.appendChild(clone);
      processChildren(holder, [vals]);
      root.innerHTML = '';
      while (holder.firstChild) root.appendChild(holder.firstChild);
    };
    inst.__render();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
