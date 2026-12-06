// Mounts every PascalCase export of a preview module into its own labelled cell under #root, in
// `order` (the order the stories are written in) first.
export default function mount(stories, order) {
  var R = window.React, D = window.ReactDOM
  var root = document.getElementById('root')
  var names = Object.keys(stories).filter(function (k) { return /^[A-Z]/.test(k) && typeof stories[k] === 'function' })
  var rank = function (k) { var i = (order || []).indexOf(k); return i < 0 ? Infinity : i }
  names.sort(function (a, b) { return rank(a) - rank(b) })
  names.forEach(function (name) {
    var cell = document.createElement('section')
    cell.className = 'ds-cell'
    if (names.length > 1) {
      var label = document.createElement('h4')
      label.textContent = name.replace(/([a-z])([A-Z])/g, '$1 $2')
      cell.appendChild(label)
    }
    var stage = document.createElement('div')
    cell.appendChild(stage)
    root.appendChild(cell)
    try {
      D.createRoot(stage).render(R.createElement(stories[name]))
    } catch (e) {
      stage.textContent = 'Could not render: ' + (e && e.message || e)
    }
  })
}
