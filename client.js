window.__ModuleLoader__.load({
  id: 'ai-reply-injector',
  factory(require) {
    const module = { exports: {} }
    const exports = module.exports
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect } = React

    const PREFIX = '/ai-reply-injector'

    async function api(path, options) {
      const r = await fetch(PREFIX + path, Object.assign({ headers: { 'content-type': 'application/json' } }, options || {}))
      return r.json().catch(() => ({}))
    }

    // Compact, wrap-friendly dock: works on a narrow browser without exploding
    // into a wide bar. Single row that wraps on small screens.
    function PresetDock() {
      const [pending, setPending] = useState(false)
      const [staged, setStaged] = useState('')
      const [value, setValue] = useState('')
      const [note, setNote] = useState('')

      useEffect(() => {
        api('/status').then(s => {
          setPending(!!s.pending)
          setStaged(typeof s.text === 'string' ? s.text : '')
        }).catch(() => {})
      }, [])

      const set = async () => {
        const v = value.trim()
        if (!v) { setNote('请输入内容'); return }
        const r = await api('/set', { method: 'POST', body: JSON.stringify({ text: v }) })
        if (r.ok && r.pending) {
          setPending(true); setStaged(v); setValue(''); setNote('已设置 ✓ 下次发送后 AI 将这样回复')
        } else setNote('设置失败')
      }
      const clear = async () => {
        await api('/clear', { method: 'POST', body: '{}' })
        setPending(false); setStaged(''); setNote('已取消')
      }

      // Fire the pending preset with an "empty" message: inject a zero-width
      // space into dsh's contenteditable composer (so its send button enables),
      // then click Send. The visible transcript stays effectively empty.
      const fireEmpty = () => {
        const div = document.querySelector('[contenteditable][role="textbox"]')
          || document.querySelector('[contenteditable]')
        if (!div) { setNote('找不到输入框'); return }
        try {
          div.focus()
          const sel = window.getSelection()
          const range = document.createRange()
          range.selectNodeContents(div); range.collapse(false)
          sel.removeAllRanges(); sel.addRange(range)
          document.execCommand('insertText', false, '\u200b')
          setTimeout(() => {
            const send = [...document.querySelectorAll('button')]
              .find(b => (b.getAttribute('aria-label') || '').toLowerCase().includes('send')
                && !b.disabled)
            if (send) send.click()
            else setNote('发送按钮未就绪，请手动发送')
          }, 120)
        } catch (e) { setNote('触发失败：' + (e?.message || e)) }
      }

      const row = {
        display: 'flex', flexWrap: 'wrap', alignItems: 'center',
        gap: '6px', padding: '6px 10px', fontSize: '12px',
        background: pending ? '#e8f5e9' : 'transparent',
        borderTop: '1px solid rgba(128,128,128,.15)',
        maxWidth: '100%', boxSizing: 'border-box',
      }
      const btn = (bg, color) => ({
        padding: '4px 10px', border: 'none', borderRadius: '6px',
        background: bg, color, cursor: 'pointer', fontSize: '12px', whiteSpace: 'nowrap',
      })

      if (pending) {
        return h('div', { style: row },
          h('span', { style: { color: '#2e7d32' } }, '✓ 预设：'),
          h('span', { style: { color: '#333', maxWidth: '100%', overflowWrap: 'anywhere' } }, staged.length > 40 ? staged.slice(0, 40) + '…' : staged),
          h('button', { onClick: fireEmpty, style: btn('#247bbf', '#fff') }, '▶ 空消息触发'),
          h('button', { onClick: clear, style: btn('#fff', '#c62828') }, '取消')
        )
      }
      return h('div', { style: row },
        h('span', { style: { color: '#666', whiteSpace: 'nowrap' } }, 'AI下次回复：'),
        h('input', {
          type: 'text', value: value,
          onChange: e => setValue(e.target.value),
          onKeyDown: e => { if (e.key === 'Enter') set() },
          placeholder: '输入后发送即生效',
          style: {
            flex: '1 1 120px', minWidth: '100px', maxWidth: '100%',
            padding: '5px 8px', border: '1px solid rgba(128,128,128,.4)',
            borderRadius: '6px', fontSize: '12px', boxSizing: 'border-box',
            background: 'transparent', color: 'inherit',
          }
        }),
        h('button', { onClick: set, style: btn('#247bbf', '#fff') }, '设置'),
        note ? h('span', { style: { color: '#888', flexBasis: '100%' } }, note) : null
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'ai-reply-injector',
          order: 10,
        }, PresetDock))
      },
    }
  },
})
