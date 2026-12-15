window.__ModuleLoader__.load({
  id: 'dsh-agent-arena',
  factory(require) {
    // React comes from the shell's seed module table; nothing else is required,
    // so this bundle needs no build step and cannot drift from client internals.
    const React = require('react')
    // react-dom provides the portal used to move the compact entry into the
    // sidebar's account row, the same technique the reference plugin uses.
    const ReactDOM = require('react-dom')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React
    // Layout effects run before paint, which is what removes the visible jump
    // when the panel is re-clamped on expand.
    const useLayoutEffect = React.useLayoutEffect ?? React.useEffect

    /* ------------------------------------------------------------------ */
    /* constants                                                           */
    /* ------------------------------------------------------------------ */

    const NS = 'dsh-arena'
    const ROUTES = {
      state: 'dsh-arena/api/state',
      models: 'dsh-arena/api/models',
      workspaces: 'dsh-arena/api/workspaces',
      create: 'dsh-arena/api/matches',
      move: 'dsh-arena/api/move',
      resign: 'dsh-arena/api/resign',
      abort: 'dsh-arena/api/abort',
      forget: 'dsh-arena/api/forget',
      prompts: 'dsh-arena/api/prompts',
      promptsReset: 'dsh-arena/api/prompts/reset',
      promptsPreview: 'dsh-arena/api/prompts/preview',
      agentPreset: 'dsh-arena/api/agent-preset',
      reopen: 'dsh-arena/api/reopen',
      retirement: 'dsh-arena/api/retirement',
      timeout: 'dsh-arena/api/timeout',
    }
    /* ---- move sounds -------------------------------------------------------
       A landing is always heard. A capture adds its own voice, and a check adds
       the call -- but a check outranks a capture, because announcing "吃" on a move
       that also delivers check buries the more important news. Only three outcomes
       exist: land, land+capture, land+check.

       The voice answers the piece rather than arriving with it: at zero delay the
       knock and the syllable fuse into one muddy burst. */

    /* ---- move sounds, embedded ------------------------------------------------
       The audio travels inside this bundle rather than behind a host route. The
       host module is loaded once at start-up while this bundle is re-read on every
       page load, so a route added by a fresh install is not there yet on the first
       run -- and a player that cannot fetch its own sounds fails silently.
       Base64 costs about a third more bytes than the mp3s; the three together are
       small enough that the trade is worth never having a silent arena. */

    /** The three move sounds, as data URIs. */
    const SFX_DATA = {
      land: 'data:audio/mpeg;base64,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',
      capture: 'data:audio/mpeg;base64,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',
      check: 'data:audio/mpeg;base64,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olqiUT/6OoCFapSOZRMzqR/lR+olQFUAAGkIBgPTNTVGIBWUs5TGRu7ZgqsdarqTUqKhkSkS7mr///lK6iykTTO5Y8g9dIlq50FQFtf5EBCWWHu2HfyP5L/nf/DuRUxBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/+1LEigAKDPc1jDylyTeiY0WUCbhVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVf/7UsSYg8jYZQJMDSrAAAA0gAAABFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV',
    }

    /** Where the sound preference lives. Client-side only: it is a property of
        this window, not of the matches, so it does not belong in the arena store. */
    const SOUND_KEY = 'dsh-arena.sound.v1'

    /** Voice offset after the knock, in milliseconds. */
    const SFX_DELAY = { capture: 150, check: 170 }
    /** Voice level relative to the knock. */
    const SFX_GAIN = { land: 1, capture: 0.70, check: 0.78 }

    /** Read the stored preference, falling back to sound on at a moderate level. */
    function readSoundPrefs() {
      const fallback = { enabled: true, volume: 0.7 }
      try {
        const raw = window.localStorage.getItem(SOUND_KEY)
        if (raw === null) return fallback
        const parsed = JSON.parse(raw)
        const volume = typeof parsed?.volume === 'number' ? parsed.volume : fallback.volume
        return {
          enabled: parsed?.enabled !== false,
          volume: Math.min(1, Math.max(0, Number.isFinite(volume) ? volume : fallback.volume)),
        }
      } catch {
        return fallback
      }
    }

    function writeSoundPrefs(prefs) {
      try {
        window.localStorage.setItem(SOUND_KEY, JSON.stringify(prefs))
      } catch {
        /* A window that refuses storage simply forgets the choice. */
      }
    }

    /**
     * Decode-once player for the three move sounds.
     *
     * Browsers refuse to start audio before a gesture, and the arena opens from a
     * click, so the context is created lazily and resumed on demand. A failed load
     * silences the arena rather than surfacing an error: a missing click is not
     * worth interrupting a match over.
     */
    function createMoveSounds() {
      let context = null
      let loading = null
      const buffers = new Map()

      // Data URIs, not routes: see the note on SFX_DATA above.
      const sources = SFX_DATA

      function ensureContext() {
        if (context !== null) return context
        const Ctor = window.AudioContext ?? window.webkitAudioContext
        if (typeof Ctor !== 'function') return null
        try {
          context = new Ctor()
        } catch {
          context = null
        }
        return context
      }

      function load() {
        if (loading !== null) return loading
        const ctx = ensureContext()
        if (ctx === null) return Promise.resolve()
        loading = Promise.all(Object.entries(sources).map(async ([name, path]) => {
          try {
            const response = await fetch(path, { credentials: 'same-origin' })
            if (!response.ok) return
            const bytes = await response.arrayBuffer()
            const buffer = await ctx.decodeAudioData(bytes)
            buffers.set(name, buffer)
          } catch {
            /* One missing sound must not stop the others. */
          }
        })).then(() => undefined)
        return loading
      }

      /** Warm the cache before the first move, so the first landing is not late. */
      function warm() {
        const ctx = ensureContext()
        if (ctx === null) return
        if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
        void load()
      }

      /** Play the knock plus, at most, one voice. */
      function play(kind) {
        const prefs = readSoundPrefs()
        if (!prefs.enabled || prefs.volume <= 0) return
        const ctx = ensureContext()
        if (ctx === null) return
        if (ctx.state === 'suspended') {
          // Resuming needs the gesture that triggered this play; if it is refused
          // the sound is simply dropped.
          void ctx.resume().catch(() => {})
        }
        if (buffers.size === 0) {
          void load()
          return
        }
        const now = ctx.currentTime
        const layers = kind === 'check' ? ['land', 'check']
          : kind === 'capture' ? ['land', 'capture']
            : ['land']
        for (const name of layers) {
          const buffer = buffers.get(name)
          if (buffer === undefined) continue
          const source = ctx.createBufferSource()
          source.buffer = buffer
          const gain = ctx.createGain()
          gain.gain.value = prefs.volume * (SFX_GAIN[name] ?? 1)
          source.connect(gain)
          gain.connect(ctx.destination)
          source.start(now + (SFX_DELAY[name] ?? 0) / 1000)
        }
      }

      return { warm, play }
    }

    /** One player shared by every board in the window. */
    const moveSounds = createMoveSounds()

    /**
     * Play the sound a move deserves.
     *
     * `ply` is the cheap way to spot a new move; a preview scrub does not change it,
     * so replaying history stays silent. The information comes from the snapshot:
     * the last history entry says whether a piece was taken, and the players say
     * whether anyone is now in check.
     */
    function useMoveSound(view) {
      const seen = useRef({ id: null, ply: -1 })
      const [armed, setArmed] = useState(false)

      // Audio cannot start before a gesture; the first pointer or key press arms it.
      useEffect(() => {
        if (armed) return undefined
        const arm = () => {
          setArmed(true)
          moveSounds.warm()
        }
        window.addEventListener('pointerdown', arm, { once: true, passive: true })
        window.addEventListener('keydown', arm, { once: true })
        return () => {
          window.removeEventListener('pointerdown', arm)
          window.removeEventListener('keydown', arm)
        }
      }, [armed])

      useEffect(() => {
        const ply = typeof view?.ply === 'number' ? view.ply : 0
        const previous = seen.current
        seen.current = { id: view?.id ?? null, ply }

        // A different match, or the first render, is not a move.
        if (previous.id !== view?.id) return
        if (ply <= previous.ply) return
        if (view.status === 'finished' && ply === 0) return

        const last = Array.isArray(view.history) && view.history.length > 0
          ? view.history[view.history.length - 1]
          : null
        const captured = last !== null && last !== undefined && last.captured !== null
        const checked = Array.isArray(view.players) && view.players.some((player) => player.inCheck === true)

        // A check outranks a capture: the call matters more than the piece.
        if (checked) moveSounds.play('check')
        else if (captured) moveSounds.play('capture')
        else moveSounds.play('land')
      }, [view?.id, view?.ply, view?.status])

      return null
    }

    /** Remembered workspace choice, so a repeat match does not reset to a guess. */
    const WORKSPACE_KEY = 'dsh-arena.workspace.v1'
    /** Panel footprint used for clamping; keep in sync with the CSS width. */
    const PANEL_WIDTH = 800
    const PANEL_MIN_HEIGHT = 260
    /** Collapsed pill footprint, used for clamping and default placement. */
    const PILL_WIDTH = 220
    const PILL_HEIGHT = 34
    const POLL_MS = 1500

    const DICT = {
      en: {
        title: 'Agent Arena',
        subtitle: 'AI vs AI and human vs AI board games',
        newMatch: 'New match',
        close: 'Close',
        collapse: 'Collapse to icon',
        expand: 'Expand',
        fullscreen: 'Fullscreen',
        exitFullscreen: 'Exit fullscreen',
        red: 'Red',
        black: 'Black',
        you: 'You',
        human: 'Human',
        ai: 'AI session',
        model: 'Model',
        provider: 'Provider',
        start: 'Start match',
        cancel: 'Cancel',
        thinking: 'thinking…',
        waiting: 'waiting for the AI session',
        yourTurn: 'your turn',
        idle: 'idle',
        error: 'error',
        moved: 'moved',
        turnIndicator: 'Turn',
        moveHistory: 'Moves',
        noMoves: 'No moves yet',
        matchOver: 'Match over',
        inProgress: 'In progress',
        openSession: 'Open session',
        noSession: 'No session',
        abortMatch: 'Abort match',
        removeMatch: 'Remove match',
        resign: 'Resign',
        chooseGame: 'Game',
        forbidHint: 'That move would leave your king in check',
        inCheckHint: 'Your king is in check',
        timeoutTitle: 'Turn timeout',
        timeoutHint: 'How long one side may think before the arena acts. 0 means no limit, and the match waits for as long as it takes. Changes are saved at once and apply from the next turn.',
        timeoutMinutes: 'Minutes',
        timeoutAction: 'When time runs out',
        timeoutWait: 'Wait',
        timeoutWaitHint: 'Mark the seat as timed out and leave the match here. Open that session to ask it to move again, or abort the match.',
        timeoutForfeit: 'Forfeit',
        timeoutForfeitHint: 'End the match and award it to the other side.',
        timeoutRetry: 'Retry',
        timeoutRetryHint: 'Wake the seat again; after the last attempt the match is awarded to the other side.',
        timeoutRetries: 'Retries',
        retirementTitle: 'Seat conversations after a match',
        retirementHint: 'Each AI seat is an ordinary conversation in your workspace. Keeping them is the default; archiving hides the finished match\'s seats and the match card brings them back. Nothing is ever deleted, and changes are saved at once.',
        retirementKeep: 'Keep',
        retirementArchive: 'Archive',
        soundTitle: 'Move sounds',
        soundHint: 'A knock on every move; a capture and a check add their own voice. '
          + 'A check takes precedence over a capture.',
        soundToggle: 'Play sounds',
        soundVolume: 'Volume',
        soundTest: 'Preview',
        resignConfirm: 'Resign this match?',
        resignConfirmYes: 'Resign',
        resignConfirmNo: 'Cancel',
        thinkingFor: 'thinking',
        secondsShort: 's',
        kindAi: 'AI',
        kindHuman: 'Human',
        chooseRed: 'Red plays',
        chooseBlack: 'Black plays',
        waitingStart: 'Choose who plays each side, and a model for every AI seat.',
        loading: 'Loading…',
        loadFailed: 'Could not reach the arena service',
        illegalMove: 'Illegal move',
        gameOver: 'Game over',
        legalMoves: 'legal moves',
        check: 'check',
        boardAria: 'Game board',
        winnerRed: 'Red wins',
        winnerBlack: 'Black wins',
        draw: 'Draw',
        reasonCheckmate: 'checkmate',
        reasonStalemate: 'stalemate',
        reasonRepetition: 'threefold repetition',
        reasonIdle: 'sixty-round rule',
        reasonResign: 'resignation',
        captured: 'Captured',
        moveCount: 'move',
        rejoined: 'Continue match',
        historyTitle: 'Move list',
        boardLegend: 'Red moves up',
        lastMove: 'Last move',
        replayHint: 'hover to review',
        aborted: 'Aborted',
        reasonRestart: 'interrupted by a restart',
        reasonUnloaded: 'the arena unloaded',
        reasonNoMove: 'the session ended its turn without a move',
        reasonUser: 'aborted by you',
        reasonUnspecified: 'the match was aborted',
        dockOpen: 'Open the arena',
        entryStyleTitle: 'Sidebar entry style',
        entryStyleHint: 'Standard keeps the labelled button in the sidebar footer. Compact shows the board icon alone, even when the sidebar is wide. Applies immediately.',
        entryStandard: 'Standard',
        entryCompact: 'Compact',
        promptTitle: 'Match prompts',
        promptHint: 'The prompts an AI player receives. Chinese and English defaults ship with the plugin and can be edited.',
        promptPresetZh: '中文',
        promptPresetEn: 'English',
        promptPresetCustom: 'Custom',
        promptPersona: 'Persona',
        promptPersonaNote: 'applies to new AI sessions only',
        promptTurn: 'Per-turn prompt',
        promptTurnNote: 'applies from the next move',
        promptPlaceholders: 'Placeholders (click to insert into the per-turn prompt)',
        promptFooter: 'Wording and protocol notes (always appended, not editable)',
        promptFooterZh: '中文',
        promptFooterEn: 'English',
        promptPreview: 'Preview',
        promptPreviewTitle: 'Exactly what the model receives',
        promptSave: 'Save',
        promptRestore: 'Restore Chinese default',
        promptSaved: 'Saved. Applies from the next move.',
        promptReset: 'Restored the Chinese default.',
        promptMissingHint: 'Note: these placeholders are unused, so the model will not see them —',
        effortLabel: 'Reasoning',
        effortProviderDefault: 'Default',
        effortDefaultNamed: 'Default ({value})',
        presetTitle: 'Match preset',
        presetHint: 'Which tools and prompt sections an AI session composes. Minimal carries no skill catalog and costs the least; Standard is complete but heavier. Applies to newly created matches.',
        presetFollow: 'Follow default',
        presetBroken: 'unavailable',
        presetEmpty: 'This deployment offers no presets.',
        presetReadFailed: 'Could not read the preset roster:',
        matchListTitle: 'Matches',
        dismissHint: 'Click anywhere to dismiss',
        matchesEmpty: 'No matches yet.',
        presetNameStandard: 'Standard',
      presetNameChat: 'Chat',
        presetNameMinimal: 'Minimal',
        presetNamePtc: 'PTC',
        presetNameCordis: 'Cordis',
        dockClose: 'Close the arena',
        errNotStarted: 'This match has not started yet.',
        errNotPending: 'This match is no longer pending.',
        errFinished: 'This match is already over.',
        errAborted: 'This match was aborted.',
        errNotActive: 'This match is not running.',
        errActive: 'Stop this match before removing it.',
        errNotFound: 'That match no longer exists.',
        errWrongTurn: 'It is not your turn.',
        errNotHuman: 'That side is played by an AI session.',
        errIllegalMove: 'That move is not legal.',
        errBadMove: 'That is not a valid move.',
        errBadSquare: 'That square does not exist.',
        errBadRequest: 'The request is missing something.',
        errUnknownGame: 'That game is not supported.',
        errPlayerSessionFailed: 'Could not create the AI session.',
        errGeneric: 'Something went wrong.',

        workspaceLabel: 'Create the AI sessions in',
        workspaceHint: 'Each AI player becomes a normal conversation in this workspace.',
        noWorkspace: 'Create a workspace first: player sessions need one to appear in the sidebar.',
      },
      zh: {
        title: '智能体竞技场',
        subtitle: 'AI 对战 AI、人与 AI 对弈',
        newMatch: '新对局',
        close: '关闭',
        collapse: '收起为小图标',
        expand: '展开',
        fullscreen: '全屏观战',
        exitFullscreen: '退出全屏',
        red: '红方',
        black: '黑方',
        you: '你',
        human: '真人',
        ai: 'AI 会话',
        model: '模型',
        provider: '服务商',
        start: '开始对局',
        cancel: '取消',
        thinking: '思考中…',
        waiting: '等待 AI 落子',
        yourTurn: '轮到你走',
        idle: '空闲',
        error: '出错',
        moved: '已落子',
        turnIndicator: '行棋方',
        moveHistory: '着法',
        noMoves: '暂无着法',
        matchOver: '对局结束',
        inProgress: '进行中',
        openSession: '打开会话',
        noSession: '无会话',
        abortMatch: '中止对局',
        removeMatch: '移除对局',
        resign: '认输',
        chooseGame: '对局类型',
        forbidHint: '这一步会被将军',
        inCheckHint: '你正被将军',
        timeoutTitle: '落子超时',
        timeoutHint: '一方思考多久之后由竞技场处理。填 0 表示不限制：对局会一直等下去。改动立即保存，从下一回合生效。',
        timeoutMinutes: '分钟',
        timeoutAction: '超时后',
        timeoutWait: '等待',
        timeoutWaitHint: '把该席位标为超时，对局停在原地。可打开该会话让它重新落子，或中止对局。',
        timeoutForfeit: '判负',
        timeoutForfeitHint: '结束对局，判另一方获胜。',
        timeoutRetry: '自动重试',
        timeoutRetryHint: '重新唤醒该席位；用完次数后判另一方获胜。',
        timeoutRetries: '重试次数',
        retirementTitle: '对局结束后的 AI 会话',
        retirementHint: '每个 AI 座位都是工作区里一个普通会话。默认保留；选归档会把已结束对局的座位从侧边栏隐藏，点对局卡片可以再打开。任何情况下都不会删除。改动立即保存。',
        retirementKeep: '保留',
        retirementArchive: '归档',
        soundTitle: '对局音效',
        soundHint: '每走一步都有落子声；吃子与将军会再叠一层语音。'
          + '同一手既吃子又将军时，只播将军。',
        soundToggle: '开启音效',
        soundVolume: '音量',
        soundTest: '试听',
        resignConfirm: '确定要认输吗？',
        resignConfirmYes: '确认认输',
        resignConfirmNo: '取消',
        thinkingFor: '已思考',
        secondsShort: '秒',
        kindAi: 'AI',
        kindHuman: '人类',
        chooseRed: '红方',
        chooseBlack: '黑方',
        waitingStart: '为红黑双方各选一位选手；AI 席位还需要选择模型。',
        loading: '加载中…',
        loadFailed: '无法连接竞技场服务',
        illegalMove: '非法着法',
        gameOver: '对局结束',
        legalMoves: '合法着法',
        check: '将军',
        boardAria: '棋盘',
        winnerRed: '红方胜',
        winnerBlack: '黑方胜',
        draw: '和棋',
        reasonCheckmate: '将死',
        reasonStalemate: '困毙',
        reasonRepetition: '三次重复局面',
        reasonIdle: '六十回合无吃子',
        reasonResign: '认输',
        captured: '吃子',
        moveCount: '步',
        rejoined: '继续对局',
        historyTitle: '着法记录',
        boardLegend: '红方在下，向上行棋',
        lastMove: '最后一手',
        replayHint: '悬停可回看',
        aborted: '已中止',
        reasonRestart: '因程序重启中断',
        reasonUnloaded: '竞技场已卸载',
        reasonNoMove: '会话结束回合但未落子',
        reasonUser: '你已中止对局',
        reasonUnspecified: '对局已中止',
        dockOpen: '打开智能体竞技场',
        entryStyleTitle: '侧栏入口样式',
        entryStyleHint: '「标准」在侧栏底部显示带文字的按钮；「简洁」只显示棋盘图标（侧栏较宽时也只显示图标）。切换后立即生效。',
        entryStandard: '标准',
        entryCompact: '简洁',
        promptTitle: '对局提示词',
        promptHint: '自定义 AI 选手收到的提示词。集成了中英文默认模板，可在此基础上修改。',
        promptPresetZh: '中文',
        promptPresetEn: 'English',
        promptPresetCustom: '自定义',
        promptPersona: '人格提示',
        promptPersonaNote: '只对新建立的 AI 会话生效',
        promptTurn: '每回合提示',
        promptTurnNote: '下一步立即生效',
        promptPlaceholders: '可用占位符（点击插入到每回合提示）',
        promptFooter: '用语与协议说明（自动追加，不可编辑）',
        promptFooterZh: '中文',
        promptFooterEn: 'English',
        promptPreview: '预览效果',
        promptPreviewTitle: 'AI 实际收到的内容',
        promptSave: '保存',
        promptRestore: '恢复中文默认',
        promptSaved: '已保存，下一步生效。',
        promptReset: '已恢复中文默认。',
        promptMissingHint: '提示：模板未使用以下占位符，AI 可能看不到这些信息——',
        effortLabel: '推理等级',
        effortProviderDefault: '默认',
        effortDefaultNamed: '默认（{value}）',
        presetTitle: '对局预设',
        presetHint: '决定 AI 会话加载哪些工具与提示。极简不含技能库，最省 token；标准功能完整但开销更大。仅影响新建立的对局。',
        presetFollow: '跟随默认',
        presetBroken: '不可用',
        presetEmpty: '此部署没有提供可选预设。',
        presetReadFailed: '无法读取预设列表：',
        matchListTitle: '对局记录',
        dismissHint: '点击任意处关闭',
        matchesEmpty: '还没有对局。',
        presetNameStandard: '标准模式',
      presetNameChat: '聊天模式',
        presetNameMinimal: '极简模式',
        presetNamePtc: 'PTC 模式',
        presetNameCordis: '创造模式',
        dockClose: '收起智能体竞技场',
        errNotStarted: '对局尚未开始。',
        errNotPending: '该对局已不在等待状态。',
        errFinished: '该对局已结束。',
        errAborted: '该对局已中止。',
        errNotActive: '该对局当前没有进行。',
        errActive: '请先中止该对局，再移除它。',
        errNotFound: '该对局已不存在。',
        errWrongTurn: '现在不是你的回合。',
        errNotHuman: '该方由 AI 会话执子。',
        errIllegalMove: '这一步不合规则。',
        errBadMove: '这不是一个有效的着法。',
        errBadSquare: '该坐标不存在。',
        errBadRequest: '请求缺少必要信息。',
        errUnknownGame: '暂不支持该棋种。',
        errPlayerSessionFailed: '无法创建 AI 会话。',
        errGeneric: '出错了。',

        workspaceLabel: 'AI 会话建立在此工作区',
        workspaceHint: '每个 AI 选手都会成为该工作区里的一个普通会话。',
        noWorkspace: '请先创建一个工作区：选手会话需要有工作区才会出现在侧边栏。',
      },
    }

    /* ------------------------------------------------------------------ */
    /* helpers                                                             */
    /* ------------------------------------------------------------------ */

    /** Resolve an arena API path against the page's own base. */
    function apiUrl(path) {
      const base = (typeof document !== 'undefined' && document.baseURI) || undefined
      try {
        return new URL(path, base).href
      } catch {
        return path
      }
    }

    /**
     * Localize one server error.
     *
     * The API returns a stable `code` plus an English developer `message`.
     * Known codes become the user's language; an unknown code falls back to the
     * message so a failure is never hidden.
     */
    function errorTextOf(error, t) {
      const code = typeof error?.code === 'string' ? error.code : ''
      const key = {
        'not-started': 'errNotStarted',
        'not-pending': 'errNotPending',
        finished: 'errFinished',
        aborted: 'errAborted',
        'not-active': 'errNotActive',
        active: 'errActive',
        'not-found': 'errNotFound',
        'unknown-game': 'errUnknownGame',
        'wrong-turn': 'errWrongTurn',
        'not-human': 'errNotHuman',
        'illegal-move': 'errIllegalMove',
        'bad-move': 'errBadMove',
        'bad-square': 'errBadSquare',
        'bad-request': 'errBadRequest',

        'player-session-failed': 'errPlayerSessionFailed',
      }[code]
      if (key !== undefined) return t(key)
      if (typeof error?.message === 'string' && error.message !== '') return error.message
      return t('errGeneric')
    }

    /** Perform one arena API call, returning the parsed payload. */
    async function api(path, { method = 'GET', body } = {}, t) {
      const response = await fetch(apiUrl(path), {
        method,
        credentials: 'same-origin',
        headers: body === undefined ? {} : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      let payload
      try {
        payload = await response.json()
      } catch {
        throw new Error(`${path} returned ${response.status} without JSON`)
      }
      if (!response.ok || payload?.ok === false) {
        // Attach the code so the caller can localize it.
        const failure = new Error(
          t === undefined ? (payload?.error?.message ?? `HTTP ${response.status}`) : errorTextOf(payload?.error, t),
        )
        failure.code = payload?.error?.code
        throw failure
      }
      return payload
    }

    /**
     * The arena is a side activity, not a startup surface: every page load
     * begins closed and at its default geometry. Nothing about the window is
     * persisted, so opening DSH never opens a board the user did not ask for.
     */
    /** Read the remembered workspace id, or null. */
    function readRememberedWorkspace() {
      try {
        const raw = window.localStorage.getItem(WORKSPACE_KEY)
        return typeof raw === 'string' && raw !== '' ? raw : null
      } catch {
        return null
      }
    }

    /** Persist the chosen workspace id; failures are non-fatal. */
    function rememberWorkspace(workspaceId) {
      try {
        if (typeof workspaceId === 'string' && workspaceId !== '') {
          window.localStorage.setItem(WORKSPACE_KEY, workspaceId)
        }
      } catch {
        // A window that cannot remember is still usable.
      }
    }

    /** Clamp a proposed position into the viewport. */
    /**
     * Clamp a proposed position into the viewport.
     *
     * The panel's own size is part of the constraint: a panel taller than the
     * viewport can only be pinned to the top, because the alternative is
     * pushing its title bar — the only way to move it — above the visible area.
     * When the panel is taller than the viewport, `y` is pinned to the margin so
     * the drag handle always stays reachable.
     */
    /**
     * Height of the host's native caption row, which on Windows is an OS-level
     * drag region: anything under it receives no pointer events at all.
     * @returns the reserved top inset in CSS pixels.
     */
    function captionInset() {
      const root = typeof document === 'undefined' ? undefined : document.documentElement
      if (root === undefined || root === null) return 0
      try {
        const raw = getComputedStyle(root).getPropertyValue('--dsh-windows-titlebar-height')
        const parsed = Number.parseFloat(raw)
        if (Number.isFinite(parsed) && parsed > 0) return parsed
      } catch {
        // Fall through to the attribute probe.
      }
      // The Windows frame reserves a caption row; other platforms do not.
      try {
        return root.hasAttribute?.('data-windows-titlebar') === true ? 40 : 0
      } catch {
        return 0
      }
    }

    function clampPosition(x, y, width, height) {
      const margin = 8
      const viewportW = window.innerWidth
      const viewportH = window.innerHeight
      // Never begin inside the caption row: the panel's own title bar would be
      // unclickable and undraggable there.
      const topBound = margin + captionInset()
      const maxX = Math.max(margin, viewportW - width - margin)
      // A panel that does not fit vertically cannot be slid: pin its top just
      // below the caption row.
      const maxY = viewportH - height - margin < topBound
        ? topBound
        : Math.max(topBound, viewportH - height - margin)
      return {
        x: Math.min(Math.max(margin, x), maxX),
        y: Math.min(Math.max(topBound, y), maxY),
      }
    }

    /**
     * Keep a panel reachable after its content changes size.
     *
     * A taller panel with an unchanged top can overflow the bottom of the
     * viewport, and a stored position from a previous layout can leave it
     * entirely off-screen. Both are repaired by re-clamping against the current
     * measured size whenever that size is known.
     */
    function reclampIntoView(node, position, setPosition) {
      if (node === null || node === undefined) return
      const rect = node.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) return
      const next = clampPosition(position.x, position.y, rect.width, rect.height)
      if (next.x !== position.x || next.y !== position.y) setPosition(next)
    }

    /** Default position: bottom-right, clear of the composer. */
    function defaultPosition(width) {
      return clampPosition(window.innerWidth - width - 28, window.innerHeight * 0.16, width, PANEL_MIN_HEIGHT)
    }

    /**
     * Default spot for the collapsed pill and the closed-window launcher.
     *
     * Both states must share one location: the user needs a single place to
     * look for the arena after closing or minimising it.
     */
    function defaultPillPosition() {
      return clampPosition(window.innerWidth - PILL_WIDTH - 20, window.innerHeight - PILL_HEIGHT - 92, PILL_WIDTH, PILL_HEIGHT)
    }

    /* ------------------------------------------------------------------ */
    /* dragging                                                            */
    /* ------------------------------------------------------------------ */

    /**
     * Shared pointer drag for the panel and the collapsed pill.
     *
     * A drag only starts after the pointer moves a few pixels, so a plain click
     * on the pill still expands it instead of being swallowed by a 0px drag.
     */
    const DRAG_THRESHOLD = 3

    /** Begin tracking a drag on `el`. */
    function beginDrag(event, ref, el) {
      if (event.button !== 0) return
      if (onControl(event.target)) return
      const node = el.current
      if (node === null || node === undefined) return
      const rect = node.getBoundingClientRect()
      ref.current = {
        pointerId: event.pointerId,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top,
        startX: event.clientX,
        startY: event.clientY,
        moved: false,
        width: rect.width,
        height: rect.height,
      }
      try {
        event.currentTarget.setPointerCapture?.(event.pointerId)
      } catch {
        // Pointer capture is a nicety, not a requirement.
      }
    }

    /** Update the position while a drag is active. */
    function moveDrag(event, ref, el, setPosition) {
      const drag = ref.current
      if (drag === null || drag.pointerId !== event.pointerId) return
      const dx = event.clientX - drag.startX
      const dy = event.clientY - drag.startY
      if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
      drag.moved = true
      setPosition(clampPosition(
        event.clientX - drag.offsetX,
        event.clientY - drag.offsetY,
        drag.width,
        drag.height,
      ))
      event.preventDefault()
    }

    /** End a drag for any pointer id that this element started, and report it. */
    function endDragWith(event, ref, done) {
      const drag = ref.current
      // Only the pointer that began the drag may end it; a second pointer is
      // ignored rather than clearing someone else's gesture.
      if (drag === null || drag.pointerId !== event.pointerId) return
      ref.current = null
      try {
        event.currentTarget.releasePointerCapture?.(event.pointerId)
      } catch {
        // Already released.
      }
      done(drag.moved)
    }

    /**
     * Whether this pointer event landed on a control rather than empty chrome.
     *
     * Clicking a control must never start a drag: pointer capture on the bar
     * would swallow the click and leave the button unresponsive.
     */
    /**
     * Whether this pointer event landed on a control rather than chrome we drag.
     *
     * Clicking a real control must never start a drag: pointer capture on the
     * bar would swallow the click and leave the button unresponsive. The
     * predicate deliberately does NOT match `[role="button"]` — the collapsed
     * pill carries that role while being the very surface meant to be dragged,
     * and excluding it made the pill both undraggable and unclickable.
     */
    function onControl(target) {
      return target?.closest?.('button, a, input, select, textarea') != null
    }

    /* ------------------------------------------------------------------ */
    /* board rendering                                                     */
    /* ------------------------------------------------------------------ */

    /**
     * Open/closed switch shared by the sidebar entry and the overlay.
     *
     * The sidebar entry and the floating window are separate slot trees with no
     * shared React context, so this tiny store is their seam. It is deliberately
     * not persisted: a page load always starts closed.
     */
    const ENTRY_STYLE_KEY = 'dsh-arena.sidebar-entry.v1'
    /** Entry styles: a labelled row, or the icon alone. */
    const ENTRY_STYLE = { standard: 'standard', compact: 'compact' }

    /**
     * Read the remembered sidebar entry style.
     * A failure to read storage must not break the button, so it falls back.
     */
    function readEntryStyle() {
      try {
        const raw = window.localStorage.getItem(ENTRY_STYLE_KEY)
        return raw === ENTRY_STYLE.compact ? ENTRY_STYLE.compact : ENTRY_STYLE.standard
      } catch {
        return ENTRY_STYLE.standard
      }
    }

    function writeEntryStyle(style) {
      try {
        window.localStorage.setItem(ENTRY_STYLE_KEY, style)
      } catch {
        // A button that cannot remember its style is still usable.
      }
    }

    /**
     * Shared state for the sidebar entry and the overlay.
     *
     * The sidebar row and the floating window are separate slot trees with no
     * shared React context, so this small store is their seam. Visibility is not
     * persisted (a page load always starts closed); the entry STYLE is, because
     * it is a user preference rather than transient window state.
     */
    const ARENA_STORE = (() => {
      let open = false
      let entryStyle = readEntryStyle()
      const listeners = new Set()
      const emit = () => { for (const listener of [...listeners]) listener() }
      return {
        get: () => open,
        set(next) {
          const value = next === true
          if (value === open) return
          open = value
          emit()
        },
        toggle() { this.set(!open) },
        getEntryStyle: () => entryStyle,
        setEntryStyle(next) {
          const value = next === ENTRY_STYLE.compact ? ENTRY_STYLE.compact : ENTRY_STYLE.standard
          if (value === entryStyle) return
          entryStyle = value
          writeEntryStyle(value)
          emit()
        },
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
      }
    })()

    /** Board geometry. Chinese chess is 9 files (a-i) by 10 ranks (0-9). */
    const FILES = 9
    const RANKS = 10

    /**
     * The characters on the counters.
     *
     * Traditional forms, which is what a carved set uses and what the type reads
     * best as: 車馬砲將 vs the simplified 车马炮将. The pieces are the one place in
     * this window where the older forms are the right call.
     */
    const GLYPHS = {
      K: { red: '帥', black: '將' },
      A: { red: '仕', black: '士' },
      E: { red: '相', black: '象' },
      H: { red: '馬', black: '馬' },
      R: { red: '車', black: '車' },
      C: { red: '炮', black: '砲' },
      P: { red: '兵', black: '卒' },
    }

    /** Square label for a board coordinate. */
    function squareName(x, y) {
      return `${String.fromCharCode(97 + x)}${y}`
    }

    /** Board coordinates from a square label, or null for a malformed one. */
    function squareCoords(name) {
      if (typeof name !== 'string' || !/^[a-i][0-9]$/.test(name)) return null
      return { x: name.charCodeAt(0) - 97, y: Number(name[1]) }
    }

    /**
     * The interactive board.
     *
     * Rendered as a real Xiangqi board: a wooden surface, the nine-file grid,
     * the river, and the palace diagonals. Pieces are drawn as round counters
     * with a rim, and moves animate by transitioning the piece's position.
     *
     * `board` is a 90-slot array of `{s, t}` or null, indexed `y * 9 + x` with
     * y 0 at Red's back rank.
     */
    /**
     * One counter, drawn one way.
     *
     * The board and the captured tray both show pieces, and they have to look like
     * the same set. The tray used to be its own styled box -- a radius, a gradient, a
     * shadow -- which read as a different kind of object sitting next to the board's
     * carved discs. Every counter in the window is drawn here now, so the two cannot
     * drift apart again.
     *
     * @param {string} side 'red' or 'black'
     * @param {string} type piece letter, e.g. 'K'
     * @param {string} [extraClass] class names for hover, check or sizing
     */
    function renderCounter(side, type, extraClass = '') {
      const glyph = GLYPHS[type]?.[side] ?? '?'
      return h('span', {
        className: `arena-piece arena-piece-${side}${extraClass === '' ? '' : ` ${extraClass}`}`,
        'aria-hidden': true,
      }, h('svg', {
        className: 'arena-piece-svg',
        viewBox: '0 0 100 100',
        preserveAspectRatio: 'xMidYMid meet',
        focusable: 'false',
      },
      // The disc, the rim and its hairline are all circles in this coordinate
      // space, so they can never disagree with each other or with the box.
      h('circle', { className: 'arena-piece-disc', cx: 50, cy: 50, r: 50 }),
      h('circle', { className: 'arena-piece-rim', cx: 50, cy: 50, r: 46 }),
      h('circle', { className: 'arena-piece-hair', cx: 50, cy: 50, r: 41 }),
      h('text', {
        className: 'arena-piece-glyph',
        x: 50, y: 50,
        textAnchor: 'middle',
        dominantBaseline: 'central',
      }, glyph)))
    }

    function Board({
      board, legalMoves, blockedMoves, interactive, selected, onSelect, onRefused,
      label, lastMove, animating, fx, checkSide, inCheck,
    }) {
      const [hover, setHover] = useState(null)
      // The square that was just refused, so it can flash. Cleared by a timer.
      const [denied, setDenied] = useState(null)

      const legalTargets = useMemo(() => {
        if (selected === null || !Array.isArray(legalMoves)) return new Set()
        const targets = new Set()
        for (const move of legalMoves) {
          if (typeof move === 'string' && move.startsWith(selected)) targets.add(move.slice(2))
        }
        return targets
      }, [legalMoves, selected])

      /**
       * Squares the selected piece can reach but may not play, because the move would
       * expose its own king.
       *
       * Hidden while the side to move is in check: in that position almost every move
       * is forbidden, and marking them all would bury the few that answer the check.
       */
      const forbiddenTargets = useMemo(() => {
        if (selected === null || inCheck === true || !Array.isArray(blockedMoves)) return new Set()
        const targets = new Set()
        for (const move of blockedMoves) {
          if (typeof move === 'string' && move.startsWith(selected)) targets.add(move.slice(2))
        }
        return targets
      }, [blockedMoves, selected, inCheck])

      const originTargets = useMemo(() => {
        const origins = new Set()
        for (const move of Array.isArray(legalMoves) ? legalMoves : []) {
          if (typeof move === 'string') origins.add(move.slice(0, 2))
        }
        for (const move of Array.isArray(blockedMoves) ? blockedMoves : []) {
          if (typeof move === 'string') origins.add(move.slice(0, 2))
        }
        return origins
      }, [legalMoves, blockedMoves])

      const cells = []
      for (let y = 9; y >= 0; y -= 1) {
        for (let x = 0; x < 9; x += 1) {
          const name = squareName(x, y)
          const piece = Array.isArray(board) ? board[y * 9 + x] : null
          const isSelected = selected === name
          const isTarget = legalTargets.has(name)
          const isForbidden = forbiddenTargets.has(name)
          // A forbidden square must stay clickable, otherwise the player gets no
          // answer at all -- which is what made a correct rule look like a broken one.
          const selectable = interactive
            && (originTargets.has(name) || (selected !== null && (isTarget || isForbidden)))
          const occupant = piece !== null && piece !== undefined ? piece : null
          // A target square that already holds a piece is a capture, and is marked
          // with a ring so taking is never confused with moving to an empty point.
          const isTake = isTarget && occupant !== null
          const kingInCheck = checkSide !== undefined && checkSide !== null
            && occupant !== null && occupant.t === 'K' && occupant.s === checkSide
          cells.push(h('button', {
            key: name,
            type: 'button',
            className: `arena-cell${isSelected ? ' arena-cell-selected' : ''}${
              isTarget ? ' arena-cell-target' : ''}${isTake ? ' arena-cell-target-take' : ''}${
              isForbidden ? ' arena-cell-forbidden' : ''}${
              denied === name ? ' arena-cell-denied' : ''}`,
            disabled: !selectable,
            'aria-disabled': isForbidden ? 'true' : undefined,
            'aria-label': `${name}${occupant === null ? '' : ` ${occupant.s === 'red' ? '红' : '黑'}`}`,
            'data-square': name,
            onClick: () => {
              if (!selectable) return
              if (isForbidden) {
                // Say why, and make the refusal visible on the square itself.
                setDenied(name)
                window.setTimeout(() => setDenied((current) => (current === name ? null : current)), 620)
                if (typeof onRefused === 'function') onRefused(name)
                return
              }
              onSelect(name)
            },
            onMouseEnter: () => setHover(name),
            onMouseLeave: () => setHover((current) => (current === name ? null : current)),
          }, occupant === null ? null : renderCounter(
            occupant.s,
            occupant.t,
            [
              hover === name ? 'arena-piece-hover' : '',
              kingInCheck ? 'arena-piece-check' : '',
            ].filter(Boolean).join(' '),
          )))
        }
      }

      const lastMoveMarks = lastMove === null || lastMove === undefined
        ? null
        : (() => {
          const fromStyle = markStyle(lastMove.from)
          const toStyle = markStyle(lastMove.to)
          if (fromStyle === null || toStyle === null) return null
          return h(React.Fragment, null,
            h('div', { className: 'arena-mark arena-mark-from', style: fromStyle }),
            h('div', { className: 'arena-mark arena-mark-to', style: toStyle }))
        })()

      const grid = h('div', { className: 'arena-grid', 'aria-hidden': true },
        h('div', { className: 'arena-grid-inner' }),
        h('div', { className: 'arena-river' }, h('span', null, '楚 河'), h('span', null, '汉 界')),
        h('div', { className: 'arena-palace arena-palace-top' }),
        h('div', { className: 'arena-palace arena-palace-bottom' }),
        lastMoveMarks)

      const surface = h('div', {
        className: `arena-board${animating ? ' arena-board-animating' : ''}`,
        role: 'grid',
        'aria-label': label,
        onContextMenu: (event) => event.preventDefault(),
      }, grid, h('div', { className: 'arena-cells' }, cells))

      const fxNode = h(BoardEffects, { fx })

      return h('div', { className: 'arena-board-wrap' }, h('div', { className: 'arena-board-shell' }, surface, fxNode))
    }

    /**
     * Absolute position for a square overlay inside the board.
     *
     * The board is 9 files (x) by 10 ranks (y), so the two axes have different
     * cell sizes: `x * (100/9)` horizontally and `y * (100/10)` vertically.
     * Using one cell size for both put the overlay about a third of a row off.
     *
     * Returns null for a missing square: history written before moves recorded
     * their coordinates has only the notation text, and a board must render
     * rather than throw because one entry lacks it.
     */
    function markStyle(squareText) {
      const coords = squareCoords(squareText)
      if (coords === null) return null
      const { x, y } = coords
      return {
        left: `${x * (100 / FILES)}%`,
        top: `${(RANKS - 1 - y) * (100 / RANKS)}%`,
        width: `${100 / FILES}%`,
        height: `${100 / RANKS}%`,
      }
    }

    /**
     * Capture and movement effects.
     *
     * Compares the previous board against the current one and plays one short
     * burst per change: the piece that just landed pulses, and a captured
     * piece leaves a fading burst on its square.
     */
    function useMoveEffects(board) {
      const previous = useRef(null)
      const [fx, setFx] = useState({ to: null, captures: [], key: 0 })

      useEffect(() => {
        const before = previous.current
        previous.current = Array.isArray(board) ? board.slice() : null
        if (before === null || !Array.isArray(board)) return
        const captures = []
        let landed = null
        for (let index = 0; index < board.length; index += 1) {
          const was = before[index] ?? null
          const now = board[index] ?? null
          if (now === null) continue
          if (was !== null && was.s !== now.s) {
            // A different side appeared where an enemy piece stood: a capture.
            captures.push({
              square: squareName(index % 9, Math.floor(index / 9)),
              piece: was,
            })
            landed = squareName(index % 9, Math.floor(index / 9))
          } else if (was === null) {
            landed = squareName(index % 9, Math.floor(index / 9))
          }
        }
        if (landed === null && captures.length === 0) return
        setFx((current) => ({ to: landed, captures, key: current.key + 1 }))
        const timer = setTimeout(() => setFx({ to: null, captures: [], key: 0 }), 520)
        return () => clearTimeout(timer)
      }, [board])

      return fx
    }

    /** Overlay layer that renders the burst effects for one board. */
    function BoardEffects({ fx }) {
      if (fx.key === 0) return null
      const parts = []

      if (fx.to !== null) {
        const style = markStyle(fx.to)
        if (style !== null) {
          parts.push(h('div', { key: `land-${fx.key}`, className: 'arena-fx-land', style }))
        }
      }
      for (const capture of fx.captures) {
        const style = markStyle(capture.square)
        if (style === null) continue
        parts.push(h('div', {
          key: `cap-${fx.key}-${capture.square}`,
          className: 'arena-fx-capture',
          style,
        }, h('span', { className: `arena-fx-glyph arena-piece-${capture.piece.s}` },
          GLYPHS[capture.piece.t]?.[capture.piece.s] ?? '')))
      }
      if (parts.length === 0) return null
      return h('div', { className: 'arena-fx-layer', 'aria-hidden': true }, parts)
    }

    /**
     * Selection state for click-to-move.
     * First click selects one of your pieces; a second click on a legal target
     * plays the move, and a click on another own piece re-selects.
     */
    function useBoardSelection({ board, legalMoves, turn, mySides, onMove, onIllegal }) {
      const [selected, setSelected] = useState(null)

      useEffect(() => {
        setSelected(null)
      }, [turn, Array.isArray(legalMoves) ? legalMoves.length : 0])

      const onSelect = useCallback((name) => {
        if (selected === null) {
          setSelected(name)
          return
        }
        if (selected === name) {
          setSelected(null)
          return
        }
        const candidate = `${selected}${name}`
        if (Array.isArray(legalMoves) && legalMoves.includes(candidate)) {
          setSelected(null)
          void onMove(selected, name)
          return
        }
        const { x, y } = squareCoords(name)
        const piece = Array.isArray(board) ? board[y * 9 + x] : null
        if (piece !== null && piece !== undefined && mySides.includes(piece.s)) {
          setSelected(name)
          return
        }
        if (Array.isArray(legalMoves) && legalMoves.some((move) => move.startsWith(selected))) {
          onIllegal?.(candidate)
        }
        setSelected(null)
      }, [board, legalMoves, mySides, onIllegal, onMove, selected])

      return { selected, onSelect }
    }

    /* ------------------------------------------------------------------ */
    /* match helpers                                                       */
    /* ------------------------------------------------------------------ */

    const MODEL_FALLBACK = { provider: '', model: '' }

    /** Flatten a ModelCatalog into selectable options. */
    function modelOptions(catalog) {
      if (catalog === null || catalog === undefined || !Array.isArray(catalog.groups)) return []
      const options = []
      for (const group of catalog.groups) {
        for (const entry of group.models ?? []) {
          options.push({
            provider: group.id,
            model: entry.id,
            label: `${group.name ?? group.id} · ${entry.name ?? entry.id}`,
            reasoning: entry.reasoning ?? null,
          })
        }
      }
      return options
    }

    /** Whether a snapshot's side belongs to a human this window controls. */
    function humanSides(view) {
      if (view === null || view === undefined) return []
      return view.players.filter((player) => player.kind === 'human').map((player) => player.side)
    }

    /** One-line status for a participant. */
    function describePlayer(player, view, t) {
      if (player.kind === 'human') return t('human')
      if (player.status === 'thinking') return t('thinking')
      if (player.status === 'error') {
        const why = statusTextOf(player.lastError, t)
        return `${t('error')}${why === null ? '' : `: ${why}`}`
      }
      if (player.status === 'moved') return t('moved')
      return t('idle')
    }

    /** Localized name for a terminal reason. */
    function reasonText(reason, t) {
      return {
        checkmate: t('reasonCheckmate'),
        stalemate: t('reasonStalemate'),
        repetition: t('reasonRepetition'),
        idle: t('reasonIdle'),
        resign: t('reasonResign'),
      }[reason] ?? reason
    }

    /**
     * Localized text for a stored abort/error code.
     *
     * The platform writes stable codes (`restart`, `unloaded`, `user`,
     * `no-move`). Matches persisted by earlier builds hold an English sentence
     * instead, and those sentences were reworded more than once, so rather than
     * enumerate every historical phrasing this recognizes the codes and treats
     * anything else as an unspecified abort — a Chinese window must never show a
     * stored English sentence. The raw value still reaches `trace.log`.
     */
    function statusTextOf(code, t) {
      if (typeof code !== 'string' || code === '') return null
      const known = {
        restart: t('reasonRestart'),
        unloaded: t('reasonUnloaded'),
        'no-move': t('reasonNoMove'),
        user: t('reasonUser'),
      }[code]
      if (known !== undefined) return known
      // A short lowercase kebab token is a code we do not know yet: show it
      // verbatim so a new code is visible rather than silently swallowed.
      if (/^[a-z][a-z-]*$/.test(code)) return code
      // Anything else is prose from an older build; never echo it into a
      // localized window. The raw value stays in trace.log.
      return t('reasonUnspecified')
    }

    /** Result headline, or the progress headline. */
    function describeOutcome(view, t) {
      if (view.status === 'finished' && view.result !== null) {
        if (view.result.winner === 'draw') {
          return `${t('draw')} · ${reasonText(view.result.reason, t)}`
        }
        const winner = view.result.winner === 'red' ? t('winnerRed') : t('winnerBlack')
        return `${winner} · ${reasonText(view.result.reason, t)}`
      }
      if (view.status === 'aborted') {
        const why = statusTextOf(view.lastError, t)
        return `${t('matchOver')} · ${why ?? t('aborted')}`
      }
      if (view.status === 'pending') return t('inProgress')
      if (view.turn === 'red') return `${t('turnIndicator')}：${t('red')}`
      if (view.turn === 'black') return `${t('turnIndicator')}：${t('black')}`
      return t('inProgress')
    }

    /* ------------------------------------------------------------------ */
    /* styles                                                              */
    /* ------------------------------------------------------------------ */

    // Component-local styles are rendered as an element so unmounting removes
    // them. Every color comes from a host theme token.
    const STYLE_ID = 'dsh-arena-style'
    // A real board, not a wireframe: warm wood, incised grid lines, round
    // counters with a beveled rim. Colors come from the host theme where a
    // token fits, and from the board's own palette where the board is artwork
    // (a chess board should not turn grey in dark mode).
    const CSS = `
    .arena-root { position: absolute; z-index: 30; pointer-events: none; }
    .arena-panel {
      position: relative;
      display: flex; flex-direction: column;
      /* The overlay layer is click-through so the conversation underneath stays
         usable. Every interactive child must therefore re-enable pointer events;
         without this the whole panel silently ignores the mouse. */
      pointer-events: auto;
      width: 800px; max-width: calc(100vw - 32px);
      max-height: calc(100vh - 40px);
      /* 宣纸: one warm sheet. The palette is deliberately fixed rather than
         themed -- the arena is a printed board on paper, and a theme switch that
         turned it grey would lose the material. Every colour below is derived
         from these tokens so the whole surface stays consistent. */
      --paper-base: #f7f1e4;
      --paper-top: #fdfaf3;
      --paper-raise: #fffdf8;
      --paper-sink: #f2ead9;
      --ink-strong: #3d3226;
      --ink-body: #52452f;
      --ink-soft: #8a7a63;
      --rule: rgba(150, 120, 70, .26);
      --rule-soft: rgba(150, 120, 70, .16);
      --cinnabar: #b0342c;
      --cinnabar-soft: rgba(176, 52, 44, .14);
      background:
        radial-gradient(120% 70% at 50% 0%, rgba(255, 253, 246, .85), transparent 62%),
        linear-gradient(180deg, var(--paper-top) 0%, var(--paper-base) 58%, #f2ebdb 100%);
      color: var(--ink-strong);
      border: 1px solid var(--rule);
      border-radius: var(--dsw-radius-lg, 16px);
      /* A printed sheet laid on a desk: a tight warm contact shadow plus a wide
         soft one. A single flat drop shadow read as a browser dialog. */
      box-shadow:
        0 1px 0 rgba(255, 255, 255, .9) inset,
        0 2px 6px rgba(88, 62, 28, .10),
        0 18px 44px -14px rgba(88, 62, 28, .34),
        0 0 0 1px rgba(255, 255, 255, .5);
      overflow: hidden; font-size: 13px;
    }
    /* Paper tooth across the whole sheet. Drawn as a pseudo-element so it sits
       under the content and never intercepts a click. */
    .arena-panel::before {
      content: ''; position: absolute; inset: 0; pointer-events: none;
      background-image:
        repeating-linear-gradient(93deg,
          rgba(150, 120, 70, .028) 0px,
          rgba(150, 120, 70, .028) 1px,
          transparent 1px,
          transparent 5px),
        repeating-linear-gradient(7deg,
          rgba(150, 120, 70, .02) 0px,
          rgba(150, 120, 70, .02) 1px,
          transparent 1px,
          transparent 9px);
      z-index: 0;
    }
    /* Every direct child paints above the tooth. */
    .arena-panel > * { position: relative; z-index: 1; }
    .arena-panel-fs {
      /* DSH paints a native Windows caption row across the top of the frame and
         marks it -webkit-app-region: drag. That is an OS-level drag area: it
         swallows every pointer event before CSS sees it, so nothing placed
         under it can be clicked or dragged. The panel therefore starts BELOW
         it, using the same clearance token the host publishes. */
      position: fixed; left: 0; right: 0; bottom: 0; width: auto; max-width: none;
      top: var(--dsh-frame-top-clearance, 0px);
      height: auto; max-height: none;
      z-index: 60; border-radius: 0; border: none;
      /* One gutter token drives the immersive geometry below. */
      --fs-gutter: 12px;
    }
    /* Immersive spectator mode.
       The board is 9:10, so HEIGHT is its binding constraint on a wide window.
       Every strip of vertical chrome therefore costs board size: the title bar
       collapses to a grab strip, the status strip moves into the side column,
       and the legend is hidden. The board then takes the full viewport height. */
    /* The control bar must never be hidden: a spectator needs a visible way out.
       It floats over the board's top edge instead of taking layout height, so it
       costs no board size while staying reachable. */
    /* The control bar stays visible and in flow, pinned to the very top-right.
       It is placed over the side column, never over the board, so it costs no
       board pixels while remaining an obvious way out. */
    /* Fullscreen keeps the SAME toolbar as the window, only pinned to the frame's
       top-right instead of occupying a row. Matching the window mode means the
       controls never jump when the user toggles fullscreen. */
    .arena-panel-fs .arena-drag {
      position: absolute; top: 12px; right: 16px; left: auto;
      min-height: 0; padding: 4px 6px; gap: 4px;
      border: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.1));
      border-radius: var(--dsw-radius-md, 10px);
      cursor: default; z-index: 20;
      background: var(--dsw-alias-bg-overlay, rgba(255,255,255,.94));
      box-shadow: var(--dsw-shadow-lv2, 0 4px 12px rgba(0,0,0,.14));
    }
    /* The title lives in the window chrome in fullscreen, so the floating bar
       carries only the controls. */
    .arena-panel-fs .arena-drag .arena-title,
    .arena-panel-fs .arena-drag .arena-grow { display: none; }
    /* In fullscreen the "New match" control is icon-only: the board owns the
       click target, and a labelled button would compete with it. */
    .arena-panel-fs .arena-bar-label { display: none; }
    .arena-panel-fs .arena-bar-btn { min-width: 30px; height: 28px; padding: 0 6px; }
    .arena-panel-fs .arena-bar-primary { padding-inline: 6px; }
    /* Immersive geometry.
       Everything is expressed against ONE height token so the board can never
       overflow: the body's own padding is subtracted first, then the column
       takes whatever is left. */
    .arena-panel-fs .arena-body {
      padding: var(--fs-gutter) 20px;
      gap: 10px;
      overflow: hidden;
      min-height: 0;
      /* ONE computed size drives the board, and it depends on the WINDOW only.
         Everything that used to sit above the board -- the match list, the result
         banner -- now floats over it, so no content can shrink or grow the board
         and there is nothing left to guess. In particular there are no per-element
         deductions: those were wrong the moment a list or a banner was absent,
         which left the board short with dead space underneath.
         The second term caps the height so board + side column always fit
         horizontally: 40px body padding + 24px column gap + 300px of side column. */
      --fs-board-h: min(
        calc(100vh - var(--dsh-frame-top-clearance, 0px) - (var(--fs-gutter) * 2)),
        calc((100vw - 40px - 24px - 300px) * 10 / 9)
      );
    }
    /* Grid, so the two columns cannot overlap; the tracks are sized from the
       computed board width rather than from content. */
    .arena-panel-fs .arena-main {
      display: grid;
      --fs-board-w: calc(var(--fs-board-h) * 0.9);
      grid-template-columns: var(--fs-board-w) minmax(300px, 1fr);
      grid-template-rows: var(--fs-board-h);
      column-gap: 24px;
      /* Centre the pair, but never let the side column run past a readable
         measure; the extra width stays as symmetric margin. */
      max-width: calc(var(--fs-board-w) + 24px + 560px);
      margin-inline: auto;
      width: 100%;
      justify-content: center;
      align-content: start;
      min-height: 0;
      flex: 1 1 auto;
    }
    .arena-panel-fs .arena-board-col {
      width: var(--fs-board-w);
      height: var(--fs-board-h);
      min-width: 0; min-height: 0;
      display: flex; flex-direction: column;
      overflow: hidden;
      /* One cell: the board is 9 wide by 10 tall, so height/10 == width/9. */
      --sq: calc(var(--fs-board-h) / 10);
    }
    /* The stage is the board's footprint plus anything that floats over it. */
    /* Float over the board, never above it.
       This line used to be a sibling of the board and therefore took vertical space:
       showing it shortened the column and pushed the board down, so the board sat in a
       different place depending on whether anything was being said -- and differently
       again in each mode. It is an overlay now, so the board never moves. Pointer
       events pass through, because it must never swallow a move. */
    .arena-notice {
      position: absolute;
      top: 10px; left: 50%; transform: translateX(-50%);
      z-index: 30;
      box-sizing: border-box;
      max-width: calc(100% - 24px);
      padding: 5px 12px;
      border-radius: 999px;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      font-size: 12px; line-height: 1.5;
      color: var(--ink-soft);
      background: rgba(255, 253, 246, .95);
      box-shadow:
        inset 0 0 0 1px var(--rule-soft),
        0 2px 8px rgba(88, 62, 28, .14);
      pointer-events: none;
    }
    .arena-notice-check {
      color: #8f231d;
      background: rgba(255, 250, 248, .96);
      box-shadow:
        inset 0 0 0 1px rgba(176, 52, 44, .30),
        0 2px 8px rgba(140, 36, 28, .16);
      font-weight: 600;
    }

    .arena-board-stage { position: relative; }
    .arena-panel-fs .arena-board-stage {
      flex: 1 1 auto;
      min-height: 0;
      display: flex;
    }
    .arena-panel-fs .arena-board-stage > .arena-board-wrap { width: 100%; }
    .arena-panel-fs .arena-board-shell {
      width: var(--fs-board-w);
      height: var(--fs-board-h);
      flex: 0 0 auto;
    }
    .arena-panel-fs .arena-board {
      height: 100%; width: 100%;
      /* Must outrank the base arena-board rule, which derives --sq from the
         WINDOWED board size: in immersive mode that left the pieces at 40% of a
         cell instead of 82%. */
      --sq: calc(var(--fs-board-h) / 10);
    }
    .arena-panel-fs .arena-board-wrap { height: 100%; min-height: 0; }
    /* The side column fills its own track. */
    .arena-panel-fs .arena-side {
      width: 100%; height: var(--fs-board-h);
      min-width: 0; min-height: 0;
      align-self: start;
      overflow: auto;
      gap: 10px;
      font-size: clamp(13px, 1.05vh + 8px, 18px);
      /* The immersive toolbar floats over the top-right corner, which is exactly
         where this column starts: without this inset it covered the turn strip.
         border-box keeps the inset inside the board's height. */
      box-sizing: border-box;
      padding-top: 46px;
    }
    .arena-panel-fs .arena-player-name { font-size: 1.15em; }
    .arena-panel-fs .arena-meta { font-size: 0.92em; }
    .arena-panel-fs .arena-status { font-size: 1em; padding: 9px 12px; }
    .arena-panel-fs .arena-badge { font-size: 0.85em; padding: 1px 6px; }
    .arena-panel-fs .arena-move { font-size: 0.85em; padding: 3px 7px; }
    .arena-panel-fs .arena-btn { font-size: 1em; padding: 8px 14px; }
    .arena-panel-fs .arena-row { padding: 8px 10px; }
    .arena-panel-fs .arena-empty { font-size: 1em; }
    .arena-panel-fs .arena-rows { font-size: 1em; max-height: 88px; }

    /* Immersive mode hides the wide strip (height is precious) and shows the
       same information at the top of the side column instead. */
    .arena-panel-fs .arena-legend { display: none; }
    .arena-panel-fs .arena-piece-glyph,
    .arena-panel-fs .arena-fx-glyph { font-size: calc(var(--sq) * 0.54); }
    /* One toolbar for both modes: a quiet title on the left, a compact group of
       same-height controls on the right. Every control shares 26px height, 6px
       radius and the same 12px type, so nothing in the row outranks anything
       else by accident. Only "New match" is filled, because it is the one action
       this window exists for. */
    .arena-drag {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      /* 40px total: 26px controls plus 7px block padding. A taller bar competed
         with the board for attention. */
      min-height: 40px;
      /* Horizontal insets live on the children so they cannot be lost. */
      padding: 7px 0;
      cursor: grab; user-select: none;
      background: linear-gradient(180deg, rgba(255, 253, 248, .96), rgba(247, 241, 228, .78));
      border-bottom: 1px solid var(--rule-soft);
    }
    .arena-title {
      display: flex; align-items: center; gap: 8px;
      font-size: 14px; font-weight: 600; letter-spacing: .06em;
      color: var(--ink-strong);
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      min-width: 0;
      /* Explicit start inset: the header must never look flush against the
         rounded corner, even if the bar's own padding is overridden. */
      padding-inline-start: 14px;
    }
    /* A carved seal before the title: the one saturated mark in the chrome, and
       the piece that makes the window read as a printed object. */
    .arena-title::before {
      content: '';
      flex: 0 0 auto;
      width: 13px; height: 13px; border-radius: 3px;
      background:
        radial-gradient(circle at 30% 26%, #c4453c, var(--cinnabar) 62%, #8c241d 100%);
      box-shadow:
        inset 0 0 0 1px rgba(255, 235, 225, .5),
        0 1px 2px rgba(120, 30, 22, .34);
    }
    /* One group, pushed to the trailing edge by the bar's space-between. */
    .arena-bar-group {
      display: flex; align-items: center; gap: 4px;
      flex: 0 0 auto;
      margin-inline-end: 12px;
    }
    .arena-bar-btn {
      box-sizing: border-box; height: 26px; min-width: 26px;
      display: inline-flex; align-items: center; justify-content: center;
      gap: 4px; padding: 0 8px; margin: 0;
      border: 0; border-radius: var(--dsw-radius-xs, 6px);
      background: transparent;
      color: var(--ink-body);
      font: inherit; font-size: 12px; line-height: 1;
      cursor: pointer; white-space: nowrap;
    }
    .arena-bar-btn:hover {
      background: rgba(150, 120, 70, .12);
      color: var(--ink-strong);
    }
    .arena-bar-btn:focus-visible {
      outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px;
    }
    /* The primary action is a GHOST button, built exactly like its neighbours.
       A white outlined box read as a foreign object in this row, and the plugin's
       own emphasis colour (the filled black used by "开始对局") is far too heavy
       for window chrome. Its label is what makes it discoverable; it is set in
       primary text so it still leads the group. */
    .arena-bar-primary {
      background: transparent;
      color: var(--cinnabar);
      font-weight: 600;
      padding-inline: 6px;
    }
    .arena-bar-primary:hover {
      background: var(--cinnabar-soft);
      color: var(--cinnabar);
    }
    .arena-bar-primary .arena-bar-glyph {
      color: var(--cinnabar);
      font-size: 14px;
    }
    .arena-bar-glyph {
      display: inline-flex; align-items: center; justify-content: center;
      font-size: 13px; line-height: 1;
    }
    .arena-bar-label { display: inline-block; }

    /* Shared layout helper: fills the remaining inline space in a flex row. The
       result banner relies on it, so it is NOT header-specific. */
    .arena-grow { flex: 1 1 auto; min-width: 0; }
    .arena-drag:active { cursor: grabbing; }
    .arena-drag-static { cursor: default; }
    /* The control group is one block; the first control sits a little further
       from the title so the two never read as a single run of text. */
    .arena-sub { color: var(--dsw-alias-label-tertiary, #6b7280); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

    .arena-icon-btn {
      display: inline-flex; align-items: center; justify-content: center;
      width: 30px; height: 30px; flex: 0 0 auto;
      border: none; border-radius: 999px;
      background: rgba(150, 120, 70, .12); color: var(--ink-body);
      cursor: pointer; font-size: 15px; line-height: 1; padding: 0;
      font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
      transition: background 130ms ease, color 130ms ease;
    }
    .arena-icon-btn:hover { background: rgba(176, 52, 44, .14); color: var(--cinnabar); }

    .arena-body { padding: 12px; display: flex; flex-direction: column; gap: 12px; overflow: auto; min-height: 0; flex: 1 1 auto; }

    /* ---- layout: board beside the monitor, stacking when narrow ---- */
    /* One explicit size drives the board and its glyphs. A percentage width on
       a shrink-to-fit flex parent is circular and collapses the board, so the
       size is declared once here and stepped down with the available width.

       The panel is capped at (100vw - 32px), so these breakpoints track the
       panel's own room rather than the raw viewport: at a 1000px viewport the
       panel is about 968px wide, which still fits a 340px board beside the
       monitor. */
    .arena-main {
      --arena-board-size: 440px;
      display: flex; gap: 16px; align-items: flex-start;
    }
    .arena-board-col { flex: 0 0 auto; width: var(--arena-board-size); display: flex; flex-direction: column; gap: 8px; }
    .arena-side { flex: 1 1 240px; min-width: 200px; display: flex; flex-direction: column; gap: 8px; }
    /* Keep the monitor beside the board while there is room for both, then
       stack. The board is the primary content, so it keeps its size longest. */
    @media (max-width: 1180px) {
      .arena-main { --arena-board-size: 390px; }
    }
    @media (max-width: 1020px) {
      .arena-main { --arena-board-size: 340px; }
    }
    @media (max-width: 900px) {
      .arena-main { flex-direction: column; align-items: stretch; }
      .arena-board-col { --arena-board-size: min(440px, calc(100vw - 96px)); align-self: center; }
    }

    /* Fullscreen geometry is defined once, next to the other .arena-panel-fs
       rules. A duplicate block used to live here and, being later in the sheet
       with equal specificity, silently overrode the immersive layout: the board
       overflowed and the control bar was pushed off-screen. Do not re-add one. */

    /* ---- plugin page: sidebar entry style -------------------------------------
       The plugin page provides its own section geometry, so this block only
       styles what it contains. Mirrors the reference plugin's radiogroup. */
    /* Rows follow the shape the host's own settings pages use: title and description
       on the left, controls right-aligned on the same line, one hairline between rows.
       A row that stacks instead would read as a different page than the one above it. */
    .arena-setting, .arena-setting-panel {
      display: flex; align-items: center; justify-content: space-between;
      gap: 28px; padding: 20px 0;
      border-top: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.07));
    }
    /* The description takes what is left, but stops at half the row: without a limit it
       grows until the controls wrap onto a second line, which is what made the timeout
       row look like two stacked rows. */
    .arena-setting-copy { min-width: 0; flex: 1 1 auto; max-width: 54%; }
    .arena-setting-copy strong {
      display: block;
      font-size: 14.5px; font-weight: 600; line-height: 1.4;
      color: var(--dsw-alias-label-primary, #1a1a1a);
    }
    .arena-setting-copy p {
      margin: 4px 0 0; font-size: 12.5px; line-height: 1.55;
      color: var(--dsw-alias-label-secondary, #6b7280);
    }
    /* A narrow page puts the controls under the copy instead of crushing them. */
    @media (max-width: 760px) {
      .arena-setting, .arena-setting-panel { flex-direction: column; align-items: stretch; gap: 12px; }
      .arena-setting-controls, .arena-sound-controls { justify-content: flex-start; }
    }
    /* ---- plugin page: prompt editor ------------------------------------------ */
    .arena-setting-stack {
      display: block;
      border-top: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.08));
      padding: 14px 0 4px;
    }
    .arena-setting-head {
      display: flex; align-items: flex-start; justify-content: space-between;
      gap: 12px; margin-bottom: 10px;
    }
    .arena-setting-field { display: block; margin: 12px 0 0; }
    .arena-setting-label {
      display: flex; align-items: baseline; gap: 6px;
      margin-bottom: 6px;
      font-size: 12px; font-weight: 600;
      color: var(--dsw-alias-label-primary, #1a1a1a);
    }
    .arena-setting-label em {
      font-style: normal; font-weight: 400; font-size: 11px;
      color: var(--dsw-alias-label-tertiary, #8b909a);
    }
    .arena-setting-textarea {
      box-sizing: border-box; display: block; width: 100%;
      padding: 8px 10px;
      border: 1px solid var(--dsw-alias-border-l3, rgba(0,0,0,.14));
      border-radius: var(--dsw-radius-sm, 8px);
      background: var(--dsw-alias-bg-layer-1, #fff);
      color: var(--dsw-alias-label-primary, #1a1a1a);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px; line-height: 1.55;
      resize: vertical;
    }
    .arena-setting-textarea:focus-visible {
      outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -1px;
    }
    .arena-setting-tokens {
      display: flex; flex-wrap: wrap; gap: 4px;
    }
    .arena-setting-token {
      box-sizing: border-box; padding: 2px 7px;
      border: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.1));
      border-radius: 999px;
      background: var(--dsw-alias-bg-layer-2, rgba(0,0,0,.04));
      color: var(--dsw-alias-label-secondary, #4b5563);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px; cursor: pointer;
    }
    .arena-setting-token:hover {
      background: var(--dsw-alias-card-fill-hover, rgba(0,0,0,.08));
      color: var(--dsw-alias-label-primary, #1a1a1a);
    }
    .arena-setting-readonly {
      box-sizing: border-box; display: block; width: 100%;
      margin: 0; padding: 8px 10px;
      max-height: 200px; overflow: auto;
      border: 1px dashed var(--dsw-alias-border-l3, rgba(0,0,0,.14));
      border-radius: var(--dsw-radius-sm, 8px);
      background: var(--dsw-alias-bg-layer-2, rgba(0,0,0,.03));
      color: var(--dsw-alias-label-secondary, #4b5563);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 11px; line-height: 1.55; white-space: pre-wrap;
    }
    .arena-setting-preview { max-height: 300px; }
    .arena-setting-warn {
      margin: 8px 0 0; font-size: 11px; line-height: 1.5;
      color: var(--dsw-alias-state-warn-primary, #b45309);
    }
    .arena-setting-ok {
      margin: 8px 0 0; font-size: 11px; line-height: 1.5;
      color: var(--dsw-alias-state-success-primary, #15803d);
    }
    .arena-setting-actions {
      display: flex; align-items: center; gap: 8px;
      margin-top: 14px;
    }
    .arena-setting-btn {
      box-sizing: border-box; height: 28px; padding: 0 12px;
      border: 1px solid var(--dsw-alias-border-l3, rgba(0,0,0,.14));
      border-radius: var(--dsw-radius-xs, 6px);
      background: var(--dsw-alias-bg-layer-1, #fff);
      color: var(--dsw-alias-label-primary, #1a1a1a);
      font: inherit; font-size: 12px; cursor: pointer;
    }
    .arena-setting-btn:hover:not(:disabled) {
      background: var(--dsw-alias-card-fill-hover, rgba(0,0,0,.05));
    }
    .arena-setting-btn:disabled { opacity: .5; cursor: default; }
    .arena-setting-primary {
      background: var(--dsw-alias-bg-layer-2, rgba(0,0,0,.06));
      font-weight: 600;
    }

    .arena-setting-choices {
      box-sizing: border-box; display: inline-flex; align-items: center;
      flex: 0 0 auto; padding: 2px; gap: 2px;
      border: 1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.07));
      border-radius: var(--dsw-radius-sm, 8px);
      background: var(--dsw-alias-bg-layer-2, rgba(0,0,0,.04));
    }
    .arena-setting-choice {
      box-sizing: border-box; height: 26px; padding: 0 12px;
      border: 0; border-radius: var(--dsw-radius-xs, 6px);
      background: transparent; color: var(--dsw-alias-label-secondary, #6b7280);
      font: inherit; font-size: 12.5px; cursor: pointer; white-space: nowrap;
      transition: background-color .12s ease, color .12s ease;
    }
    .arena-setting-choice:hover:not(:disabled):not(.isSelected) {
      background: var(--dsw-alias-card-fill-hover, rgba(0,0,0,.05));
      color: var(--dsw-alias-label-primary, #1a1a1a);
    }
    /* The selected segment reads as the raised one, not as a filled accent: the page
       already has an accent colour and a block of it competes with the controls. */
    .arena-setting-choice:disabled { opacity: .5; cursor: default; }
    /* Controls wrap as a unit, so a label moves to the next line instead of being
       squeezed into a column two characters wide. */
    .arena-setting-controls {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end;
      flex: 0 1 auto; gap: 10px 14px;
    }
    .arena-timeout-field {
      display: inline-flex; align-items: center; gap: 8px;
      white-space: nowrap;
      font-size: 12.5px; color: var(--dsw-alias-label-secondary, #6b7280);
    }
    .arena-setting-input {
      box-sizing: border-box; width: auto; height: 30px; padding: 0 10px;
      border: 1px solid var(--dsw-alias-border-l3, rgba(0,0,0,.14));
      border-radius: var(--dsw-radius-xs, 6px);
      background: var(--dsw-alias-bg-layer-1, #fff);
      color: var(--dsw-alias-label-primary, #1a1a1a);
      font: inherit; font-size: 12.5px;
    }
    .arena-setting-input:focus-visible {
      outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -1px;
    }
    .arena-setting-input:disabled { opacity: .55; }
    .arena-timeout-number { width: 84px; text-align: right; }
    .arena-sound-controls {
      display: flex; align-items: center; flex-wrap: wrap; gap: 10px 14px;
      justify-content: flex-end; flex: 0 1 auto;
    }
    /* A pill switch: track plus a knob that slides, green when on and neutral when off,
       matching the switches the host uses on its own settings pages. */
    .arena-switch {
      position: relative; box-sizing: border-box;
      width: 46px; height: 26px; padding: 0;
      flex: 0 0 auto;
      border: 0; border-radius: 999px; cursor: pointer;
      background: var(--dsw-alias-fill-tertiary, rgba(120, 120, 128, .32));
      transition: background-color .16s ease;
    }
    .arena-switch.isOn { background: var(--dsw-alias-state-success-primary, #34c759); }
    .arena-switch:disabled { opacity: .5; cursor: default; }
    .arena-switch:focus-visible {
      outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px;
    }
    .arena-switch-knob {
      position: absolute; top: 3px; left: 3px;
      width: 20px; height: 20px; border-radius: 50%;
      background: #fff;
      box-shadow: 0 1px 2px rgba(0, 0, 0, .22);
      transition: transform .16s ease;
    }
    .arena-switch.isOn .arena-switch-knob { transform: translateX(20px); }
    .arena-sound-volume {
      display: inline-flex; align-items: center; gap: 8px;
      font-size: 12px; color: var(--dsw-alias-label-secondary, #6b7280);
    }
    .arena-sound-volume input { width: 96px; }
    .arena-sound-volume input:disabled { opacity: .45; }
    .arena-sound-value {
      font-variant-numeric: tabular-nums; min-width: 34px; text-align: right;
    }
    .arena-setting-choice:hover {
      background: var(--dsw-alias-interactive-bg-hover, rgba(0,0,0,.06));
      color: var(--dsw-alias-label-primary, #1a1a1a);
    }
    /* The selected segment reads as the raised one rather than as a filled accent:
       a block of the accent colour competes with the controls around it. */
    .arena-setting-choice.isSelected {
      background: var(--dsw-alias-bg-layer-1, var(--dsw-alias-bg-overlay, #fff));
      color: var(--dsw-alias-label-primary, #1a1a1a);
      font-weight: 600;
      box-shadow: 0 1px 2px rgba(16, 24, 40, .10), 0 0 0 1px rgba(16, 24, 40, .06);
    }
    .arena-setting-choice:focus-visible {
      outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 0;
    }

    /* ---- sidebar account row (compact style) ----------------------------------
       The compact entry is portalled beside the account name, matching the
       reference plugin: a 26x26 icon target that reads as part of that row
       rather than as a second footer action. */
    .arena-account-entry {
      display: inline-flex; align-items: center; flex: none;
    }
    .arena-account-button {
      box-sizing: border-box; width: 26px; height: 26px; min-width: 26px;
      display: inline-flex; align-items: center; justify-content: center;
      padding: 0; margin: 0; border: 0; border-radius: 6px;
      background: transparent; color: var(--dsw-alias-label-secondary, #6b7280);
      cursor: pointer; font: inherit; outline: 0;
    }
    .arena-account-button:hover {
      background: var(--dsw-alias-interactive-bg-hover, rgba(0,0,0,.06));
      color: var(--dsw-alias-label-primary, #1a1a1a);
    }
    .arena-account-button:focus-visible {
      outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 0;
    }
    /* The open arena is marked in the host's accent colour, as on its own rows. */
    .arena-account-entry .arena-account-button[aria-pressed="true"] {
      color: var(--dsw-alias-brand-primary);
    }
    .arena-account-glyph {
      display: inline-flex; align-items: center; justify-content: center;
      width: 16px; height: 16px;
    }

    /* ---- sidebar foot entry ---------------------------------------------------
       Mirrors the host's footer-lane contract (see ds-harness-remote): a 42px
       labelled row while the sidebar is wide, a 36x36 icon target in the rail.
       Only our own element is styled, so neighbouring footer actions, usage and
       Settings keep their own geometry. */
    /* Both styles sit in the SAME 36px box with the SAME 18px glyph, so the icon
       lands on the same pixel row and at the same size either way. Only the
       presence of the label widens the clickable area — it must not move the
       icon or scale it. */
    /* Copied from ds-harness-remote's footer entry so the two sit on the same
       baseline: the lane lays its occupants out inline, so any difference in
       box height or display mode shifts one against the other. Same
       display/margin/height as the reference, nothing invented here. */
    .arena-dock-entry {
      box-sizing: border-box; flex: none;
      width: 36px; min-width: 36px; display: block; margin: 4px 2px;
    }
    .arena-dock-entry.arena-dock-wide {
      flex: 0 1 auto; width: fit-content; min-width: 36px; max-width: 100%;
      height: 42px;
    }
    .arena-dock-button {
      box-sizing: border-box; width: 36px; height: 36px; min-height: 36px;
      display: flex; align-items: center; justify-content: center;
      gap: 0; padding: 0; margin: 0;
      border: 0; border-inline: 0;
      border-radius: var(--dsw-radius-md, 12px);
      outline: 0;
      background: transparent; color: var(--dsw-alias-label-primary);
      font: inherit; cursor: pointer;
    }
    /* The labelled style keeps the same 36px row height and the same glyph box;
       it only gains inline padding and left alignment for the text. */
    .arena-dock-entry.arena-dock-wide .arena-dock-button {
      width: auto; max-width: 100%; min-width: 0; height: 42px;
      justify-content: flex-start;
      gap: var(--dsh-sidebar-label-gap, 6px);
      padding: 0 calc(var(--dsh-sidebar-row-padding, 12px) - var(--dsh-sidebar-paint-inset, 3px));
      border-inline: var(--dsh-sidebar-paint-inset, 3px) solid transparent;
      background-clip: padding-box; font-size: 14px; line-height: 22px; text-align: start;
    }
    /* Keyboard focus is shown with the host's ring, never a default outline,
       which would appear as a black box around the control. */
    .arena-dock-button:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(0,0,0,.06)); }
    .arena-dock-button:focus:not(:focus-visible) { outline: 0; }
    .arena-dock-button:focus-visible {
      outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px;
    }
    /* The glyph box is exactly the drawn size. Sizing the svg to "100%" of a
       stretched flex item produced a non-square, oversized icon next to the
       host's own 16px footer glyph. */
    .arena-dock-glyph {
      box-sizing: border-box; width: 16px; height: 16px; flex: 0 0 16px;
      display: inline-flex; align-items: center; justify-content: center;
      color: var(--dsw-alias-label-primary);
    }
    .arena-dock-glyph svg { display: block; }
    /* The active state marks the open arena in the host's accent colour. */
    .arena-dock-entry.arena-dock-active .arena-dock-glyph {
      color: var(--dsw-alias-brand-primary);
    }
    .arena-dock-label {
      min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    /* Opening the arena must not resize or move this control: only the glyph
       colour changes. Any width adjustment here makes the button jump between
       states, which reads as two different controls. */

    /* ---- the board ---- */
    .arena-board-wrap { display: flex; flex-direction: column; gap: 4px; align-items: stretch; }
    /* The shell carries the board's footprint so the effects layer can sit on
       top of the pieces instead of under them. */
    .arena-board-shell { position: relative; width: 100%; }
    .arena-board {
      position: relative;
      width: 100%;
      /* Geometry tokens. --cell-w/--cell-h are percentages of the board for
         positioning bands; --sq is the shorter cell side in absolute units for
         anything circular or type-bearing (a percentage cannot serve both axes
         here: the board is 9 wide by 10 tall). */
      --cell-w: calc(100% / 9);
      --cell-h: calc(100% / 10);
      /* A cell is one ninth of the board's width (the board is 9:10, so its
         height divides identically). Dividing by 10 made the token 10% small,
         which quietly shrank every piece and glyph. */
      --sq: calc(var(--arena-board-size, 440px) / 9);
      aspect-ratio: 9 / 10;
      border-radius: 8px;
      padding: 0;
      background:
        radial-gradient(90% 60% at 50% 4%, rgba(255, 253, 245, .95), transparent 58%),
        linear-gradient(168deg, #f3e4c6 0%, #ecd9b4 44%, #e3cda2 100%);
      box-shadow:
        inset 0 0 0 1px rgba(120, 88, 44, .46),
        inset 0 0 0 3px rgba(248, 238, 218, .9),
        inset 0 0 0 4px rgba(120, 88, 44, .22),
        inset 0 2px 10px rgba(120, 84, 40, .16),
        inset 0 -2px 10px rgba(120, 84, 40, .1),
        0 2px 4px rgba(88, 62, 28, .12),
        0 10px 24px -10px rgba(88, 62, 28, .34);
      user-select: none;
      overflow: hidden;
    }
    /* Wood grain: repeating thin diagonals at very low contrast. */
    .arena-board::before {
      content: ''; position: absolute; inset: 0; pointer-events: none;
      /* Paper fibres replace the wood grain: two crossed hairline weaves at very
         low contrast, which is what makes the surface read as fibrous. */
      background-image:
        repeating-linear-gradient(92deg,
          rgba(150, 116, 66, .05) 0px,
          rgba(150, 116, 66, .05) 1px,
          transparent 1px,
          transparent 4px),
        repeating-linear-gradient(4deg,
          rgba(150, 116, 66, .035) 0px,
          rgba(150, 116, 66, .035) 1px,
          transparent 1px,
          transparent 7px);
      opacity: .9;
    }

    .arena-grid { position: absolute; inset: 0; pointer-events: none; }
    /* The 8x9 interior grid, drawn as lines between square centres. */
    /* Lines run through the piece centres: half a cell of inset on every side,
       with 8 interior vertical gaps and 9 interior horizontal gaps. */
    .arena-grid-inner {
      position: absolute;
      left: calc(var(--cell-w) / 2); right: calc(var(--cell-w) / 2);
      top: calc(var(--cell-h) / 2); bottom: calc(var(--cell-h) / 2);
      background-image:
        linear-gradient(to right, rgba(96, 68, 32, .58) 1px, transparent 1px),
        linear-gradient(to bottom, rgba(96, 68, 32, .58) 1px, transparent 1px);
      background-size: calc(100% / 8) 100%, 100% calc(100% / 9);
      background-position: 0 0;
      box-shadow: 0 0 0 1px rgba(96, 68, 32, .58);
    }
    /* Geometry shared by the grid, the river and the palaces.
       Two families of value are needed and they are NOT interchangeable:
       - --cell-w / --cell-h are percentages of the board, used for positioning
         bands (a percentage resolves against the board itself).
       - --sq is the board's shorter cell side in absolute units, used for
         anything that must stay circular or hold type (a piece, a glyph).
         A board cell is 1/9 of the width and 1/10 of the height, and the board
         is 9:10, so the width cell is the smaller one. */
    /* The river: a clear band between the two halves, carrying 楚河 / 汉界.
       Set in a serif face at a readable size, spaced apart, with a hairline rule
       on each side so the band reads as a deliberate part of the board. */
    /* 楚河 汉界 is lettering on the board, not a filled strip.
       It used to sit on its own lighter band with a hairline rule along the top
       and bottom edges. Those rules doubled the two rank lines the grid already
       draws there and the band stopped half a cell short of them, which read as
       a smear rather than as part of the board. Only the words are drawn now. */
    .arena-river {
      position: absolute;
      left: calc(var(--cell-w) / 2); right: calc(var(--cell-w) / 2);
      /* One pixel in from each rank line, so those lines stay visible as the
         river's own edges. */
      top: calc(var(--cell-h) * 4.5 + 1px);
      height: calc(var(--cell-h) - 2px);
      display: flex; align-items: center; justify-content: center; gap: 14%;
      /* The river's job is to hide the vertical grid lines across this band. Its
         own rules used to sit a pixel inside the rank lines, doubling them and
         looking like a smear. The gradient is the board's own, sampled from the
         band's position on it (a 10x tall layer centred on the box shows the
         middle tenth), so the fill is seamless and only the lines are masked. */
      background-image: linear-gradient(168deg, #f3e4c6 0%, #ecd9b4 44%, #e3cda2 100%);
      background-size: 100% 1000%;
      background-position: 0 50%;
      background-repeat: no-repeat;
      box-shadow: none;
      color: rgba(112, 74, 40, .7);
      font-family: "KaiTi", "STKaiti", "Kaiti SC", "Songti SC", "SimSun", serif;
      /* Sized against the cell, not the board: at 0.4 of the short side the
         lettering read as a caption rather than as part of the board. */
      font-size: calc(var(--sq) * 0.56);
      font-weight: 700;
      letter-spacing: .18em;
      text-shadow: 0 1px 0 rgba(255, 252, 244, .9);
      user-select: none;
      pointer-events: none;
    }
    .arena-river span {
      position: relative;
      display: inline-block;
      line-height: 1;
    }
    /* Palace diagonals: an X across each side's 3x3 box (files d-f).
       The box must span cell CENTRES, not cell edges, so it starts half a cell
       in from file d: left = 3.5 cells, width = 2 cells (d-centre to f-centre).
       Getting this wrong shifts the X half a cell off the pieces it connects. */
    .arena-palace {
      position: absolute;
      left: calc(var(--cell-w) * 3.5);
      width: calc(var(--cell-w) * 2);
      height: calc(var(--cell-h) * 2);
    }
    .arena-palace-top {
      top: calc(var(--cell-h) * 0.5);
      background:
        linear-gradient(to bottom right, transparent calc(50% - 1px), rgba(96,68,32,.55) 50%, transparent calc(50% + 1px)),
        linear-gradient(to bottom left, transparent calc(50% - 1px), rgba(96,68,32,.55) 50%, transparent calc(50% + 1px));
    }
    .arena-palace-bottom {
      bottom: calc(var(--cell-h) * 0.5);
      background:
        linear-gradient(to bottom right, transparent calc(50% - 1px), rgba(96,68,32,.55) 50%, transparent calc(50% + 1px)),
        linear-gradient(to bottom left, transparent calc(50% - 1px), rgba(96,68,32,.55) 50%, transparent calc(50% + 1px));
    }

    /* Last-move markers sit under the pieces. */
    /* 朱砂: the origin is a quiet ring, the destination a filled seal-print.
       Neither may be drawn with a border-radius. A board cell is 9:10, so a radius
       on it produces a capsule or a rounded square rather than a ring -- the same
       trap the counters fell into. A circle-closest-side gradient is a true
       circle sized to the shorter side, whatever the cell's aspect ratio is. */
    .arena-mark { position: absolute; pointer-events: none; }
    .arena-mark::after {
      content: ''; position: absolute; inset: 0;
      background-repeat: no-repeat;
      background-position: center;
    }
    .arena-mark-from::after {
      background-image: radial-gradient(circle closest-side at 50% 50%,
        transparent 0 74%,
        rgba(176, 52, 44, .45) 74%,
        rgba(176, 52, 44, .45) 80%,
        transparent 80%);
    }
    .arena-mark-to::after {
      background-image: radial-gradient(circle closest-side at 50% 50%,
        rgba(176, 52, 44, .16) 0 72%,
        rgba(176, 52, 44, .30) 72% 78%,
        rgba(176, 52, 44, .85) 78% 84%,
        transparent 84%);
    }

    /* ---- squares and pieces ---- */
    .arena-cells {
      position: absolute; inset: 0;
      display: grid; grid-template-columns: repeat(9, 1fr); grid-template-rows: repeat(10, 1fr);
    }
    .arena-cell {
      position: relative; display: flex; align-items: center; justify-content: center;
      background: transparent; border: none; padding: 0; cursor: default;
      font-family: inherit; -webkit-tap-highlight-color: transparent;
    }
    .arena-cell:disabled { cursor: default; }
    .arena-cell:focus-visible { outline: 2px solid rgba(176,52,44,.7); outline-offset: -2px; border-radius: 6px; }
    /* Legal-move hint: an ink dot, the way a printed diagram marks a choice. A
       saturated green blob read as a game overlay, not as a printed board. */
    /* The hint is painted across the whole cell and the gradient decides the
       shape: percentages of a 9:10 cell are not a circle, and neither is a radius
       on it. circle-closest-side is. */
    .arena-cell-target::before {
      content: ''; position: absolute; inset: 0;
      background-image: radial-gradient(circle closest-side at 50% 50%,
        rgba(96, 68, 32, .58) 0 11%,
        rgba(96, 68, 32, .34) 11% 13%,
        transparent 13%);
      background-repeat: no-repeat;
    }
    /* A square the piece can reach but may not play, because the move would expose
       its own king. Drawn as a dashed ring: present enough to answer "why can't I go
       that way", muted enough that it never competes with a real move. The same
       circle-closest-side trick as everywhere else on this board, so the shape is a
       circle whatever the cell's aspect ratio is. */
    .arena-cell-forbidden::before {
      content: ''; position: absolute; inset: 0;
      background-image: radial-gradient(circle closest-side at 50% 50%,
        transparent 0 41%,
        rgba(112, 98, 78, .72) 41% 45%,
        transparent 45%);
      background-repeat: no-repeat;
      -webkit-mask-image: repeating-conic-gradient(#000 0 12deg, transparent 12deg 24deg);
      mask-image: repeating-conic-gradient(#000 0 12deg, transparent 12deg 24deg);
    }
    /* Refusing a click has to be visible: the square flashes and settles. */
    @keyframes arena-denied {
      0% { box-shadow: inset 0 0 0 2px rgba(176, 52, 44, .85); }
      100% { box-shadow: inset 0 0 0 2px rgba(176, 52, 44, 0); }
    }
    .arena-cell-denied { animation: arena-denied 620ms ease-out forwards; }

    /* A capture target gets a ring instead of a dot, so taking is never mistaken
       for moving into an empty square. */
    .arena-cell-target-take::before {
      background-image: radial-gradient(circle closest-side at 50% 50%,
        transparent 0 35%,
        rgba(176, 52, 44, .55) 35% 39%,
        transparent 39%);
    }
    .arena-cell-selected { background: rgba(176, 52, 44, .10); }

    /* A board cell is 1/9 wide by 1/10 tall, so it is not square. A piece sized
       with a percentage width plus aspect-ratio inherits that skew and renders as
       an ellipse. Sizing from one dimension keeps it a true circle. */
    /* ---- overlays that float over the board ---------------------------------
       The result notice and the match list live here. Both replace the board
       visually, so neither may participate in layout: the board must measure the
       same whether a panel is open or not. */
    .arena-overlay {
      position: absolute; inset: 0;
      display: flex; align-items: center; justify-content: center;
      padding: 14px;
      border-radius: 8px;
      /* Paper, not glass: a warm wash that reads as a sheet laid over the board. */
      /* Light enough that the board's shape and the pieces behind it stay
         perceptible, dense enough that the panel's own text reads cleanly. At
         near-full opacity the board simply vanished and the window read as blank. */
      background:
        radial-gradient(120% 80% at 50% 0%, rgba(255, 253, 246, .945), rgba(246, 238, 222, .935));
      box-shadow: inset 0 0 0 1px rgba(150, 120, 70, .22);
      z-index: 40;
      cursor: pointer;
      animation: arena-overlay-in 170ms cubic-bezier(.2, .8, .3, 1);
    }
    @keyframes arena-overlay-in {
      from { opacity: 0; transform: scale(.985); }
      to { opacity: 1; transform: scale(1); }
    }
    .arena-overlay-card {
      box-sizing: border-box;
      max-width: 100%; max-height: 100%; overflow: auto;
      display: flex; flex-direction: column; gap: 8px;
      cursor: default;
    }
    .arena-overlay-hint {
      font-size: 11px; letter-spacing: .04em; text-align: center;
      color: var(--ink-soft);
    }
    /* The result notice is the prize of the whole window: give it presence. */
    .arena-overlay-result .arena-overlay-card {
      min-width: min(320px, 100%);
      padding: 18px 20px 14px;
      border-radius: 12px;
      background: linear-gradient(180deg, var(--paper-raise), rgba(250, 243, 229, .96));
      box-shadow:
        0 1px 0 rgba(255, 255, 255, .95) inset,
        0 3px 10px rgba(88, 62, 28, .14),
        0 22px 48px -18px rgba(88, 62, 28, .42);
      border: 1px solid var(--rule);
    }
    .arena-overlay-result .arena-result {
      border: none; background: none; padding: 0; gap: 12px;
    }
    .arena-overlay-result .arena-result-trophy { font-size: 30px; }
    .arena-overlay-result .arena-result-title { font-size: 20px; letter-spacing: .04em; }
    .arena-overlay-result .arena-result-reason { font-size: 12px; }
    /* The match list keeps its rows reachable without stretching the board. */
    .arena-matches-card {
      box-sizing: border-box;
      width: min(520px, 100%);
      padding: 12px;
      border-radius: 12px;
      background: linear-gradient(180deg, var(--paper-raise), rgba(250, 243, 229, .96));
      border: 1px solid var(--rule);
      box-shadow:
        0 1px 0 rgba(255, 255, 255, .95) inset,
        0 3px 10px rgba(88, 62, 28, .14),
        0 22px 48px -18px rgba(88, 62, 28, .42);
    }
    .arena-matches-card .arena-card-head { margin-bottom: 8px; }
    .arena-matches-card .arena-rows {
      max-height: min(52vh, 380px);
      gap: 6px;
    }
    /* Trailing room for the remove control: flush against the card edge it read
       as part of the border instead of as a button. */
    .arena-matches-card .arena-row { padding: 8px 12px 8px 10px; gap: 10px; }
    .arena-matches-card .arena-row .arena-icon-btn { margin-inline-start: 4px; }

    /* ---- captured material ---------------------------------------------------
       Small discs under a player's model line: how much that side has taken. */
    .arena-tray {
      display: flex; flex-wrap: wrap; gap: 2px; align-items: center;
      margin-top: 4px;
    }
    /* A tray chip is a board counter at 18px, not a box that resembles one. The
       descendant rules override the board's cell-derived size for this slot only. */
    .arena-tray-piece {
      display: inline-flex; flex: 0 0 18px;
      width: 18px; height: 18px;
    }
    .arena-tray-piece .arena-piece {
      width: 100%; height: 100%;
      filter: drop-shadow(0 1px 1px rgba(88, 62, 28, .30));
    }

    /* 棋子: carved wooden discs on paper. Both sides share the same warm body so
       the board reads as one material; only the engraved glyph and its ring carry
       the side, which is how a real set is made. */
    /* ---- counters ------------------------------------------------------------
       Drawn as SVG, not as a styled box. Every box-based attempt -- a radius, a
       clip path, both -- draws relative to the element's own aspect ratio, which
       this window does not actually control: measured in the running app the box
       was not square, so a 50% radius rounded the corners instead of making a
       circle, and a 50% clip path drew a circle larger than the box and left its
       corners behind. Inside a viewBox the geometry is fixed, so the disc is round
       whatever the box turns out to be. */
    .arena-piece {
      position: relative;
      width: calc(var(--sq) * 0.82);
      height: calc(var(--sq) * 0.82);
      flex: 0 0 auto;
      display: flex; align-items: center; justify-content: center;
      transition:
        transform 150ms cubic-bezier(.2,.8,.3,1),
        filter 150ms ease;
      filter: drop-shadow(0 2px 2px rgba(88, 62, 28, .28));
      z-index: 2;
    }
    .arena-piece-svg {
      display: block; width: 100%; height: 100%;
      overflow: visible;
    }
    .arena-piece-disc { stroke: none; }
    .arena-piece-rim { fill: none; stroke-width: 4; }
    .arena-piece-hair { fill: none; stroke: rgba(255, 253, 246, .92); stroke-width: 2.5; }
    /* Flat fills: a paint-server url() would need <defs> repeated in every
       counter, and duplicate ids across a board are their own trap. The rim and
       its hairline already give the disc its edge. */
    .arena-piece-red .arena-piece-disc { fill: #f2e0c2; }
    .arena-piece-red .arena-piece-rim { stroke: rgba(168, 35, 31, .82); }
    .arena-piece-red { color: #9e1f1b; }
    .arena-piece-black .arena-piece-disc { fill: #e6e0d4; }
    .arena-piece-black .arena-piece-rim { stroke: rgba(35, 38, 42, .8); }
    .arena-piece-black { color: #23262a; }
    .arena-piece-glyph {
      font-family: "KaiTi", "STKaiti", "Kaiti SC", "Songti SC", "SimSun", serif;
      font-weight: 700;
      /* In viewBox units: the glyph is 62 of the 100 box. */
      font-size: 62px;
      fill: currentColor;
    }

    .arena-piece-hover { transform: translateY(-1px) scale(1.05); }
    /* A king in check breathes a cinnabar halo. It is the one piece that must be
       findable at a glance, and no colour on the board competes with it. */
    .arena-piece-check .arena-piece-rim {
      animation: arena-check-rim 1.5s ease-in-out infinite;
    }
    @keyframes arena-check-rim {
      0%, 100% { stroke: rgba(176, 52, 44, .85); stroke-width: 4; }
      50% { stroke: rgba(176, 52, 44, 1); stroke-width: 7; }
    }
    @keyframes arena-check {
      0%, 100% {
        box-shadow:
          0 1px 1px rgba(88, 62, 28, .3),
          0 0 0 2px rgba(176, 52, 44, .8),
          0 0 12px 2px rgba(176, 52, 44, .5);
      }
      50% {
        box-shadow:
          0 1px 1px rgba(88, 62, 28, .3),
          0 0 0 4px rgba(176, 52, 44, .95),
          0 0 26px 6px rgba(176, 52, 44, .7);
      }
    }

    /* ---- move effects ---- */
    .arena-fx-layer { position: absolute; inset: 0; pointer-events: none; z-index: 3; }
    /* The landing flash is painted, not rounded. A board cell is 9:10, so any
       radius on it -- 8px or 999px -- gives a capsule: this was the last mark on
       the board still flashing as a rounded square. A circle-closest-side gradient
       is a true circle in that box, and the pulse is carried by a uniform scale,
       which cannot distort a circle. */
    .arena-fx-land {
      position: absolute; pointer-events: none;
      background-image: radial-gradient(circle closest-side at 50% 50%,
        rgba(176, 52, 44, .22) 0 30%,
        rgba(176, 52, 44, .30) 30% 36%,
        rgba(176, 52, 44, .85) 36% 41%,
        transparent 41%);
      background-repeat: no-repeat;
      animation: arena-land 420ms ease-out forwards;
    }
    @keyframes arena-land {
      0% { opacity: .95; transform: scale(.86); }
      65% { opacity: .6; transform: scale(1.06); }
      100% { opacity: 0; transform: scale(1.18); }
    }
    .arena-fx-capture {
      position: absolute; display: flex; align-items: center; justify-content: center;
      pointer-events: none;
      /* Same rule as everywhere else on this board: the box is a 9:10 cell, so a
         box-shadow ring would spread out square. The ring is painted instead. */
      background-image: radial-gradient(circle closest-side at 50% 50%,
        transparent 0 84%,
        rgba(176, 52, 44, .55) 84% 90%,
        transparent 90%);
      background-repeat: no-repeat;
      animation: arena-capture 480ms cubic-bezier(.3,.7,.4,1) forwards;
    }
    .arena-fx-glyph {
      font-size: calc(var(--arena-board-size, 440px) / 9 * 0.52); font-weight: 700;
      font-family: "KaiTi", "STKaiti", "Kaiti SC", "Songti SC", "SimSun", serif;
      opacity: .9;
    }
    /* A captured piece scatters like ink: it swells, fades, and its ring blows
       outward. Nothing else on the board uses this motion, so a capture is never
       mistaken for a landing. */
    @keyframes arena-capture {
      0% { transform: scale(1) rotate(0deg); opacity: 1; }
      35% { transform: scale(1.3) rotate(-6deg); opacity: .8; }
      100% { transform: scale(.35) rotate(-16deg); opacity: 0; }
    }
    .arena-board-animating .arena-piece { transition: transform 200ms ease; }

    /* ---- monitor cards ---- */
    .arena-card {
      border: 1px solid var(--rule-soft);
      border-radius: 8px;
      background: linear-gradient(180deg, var(--paper-raise), rgba(255, 253, 248, .62));
      padding: 9px 11px; display: flex; flex-direction: column; gap: 3px;
      position: relative; overflow: hidden;
      transition: box-shadow 180ms ease, border-color 180ms ease, background 180ms ease;
      box-shadow: 0 1px 2px rgba(88, 62, 28, .06);
    }
    /* The whole card of the side to move lifts and glows. A small badge alone was
       easy to miss while watching two models play. */
    .arena-card-turn {
      border-color: rgba(176, 52, 44, .42);
      background: linear-gradient(180deg, #fffaf2, rgba(253, 245, 234, .9));
      box-shadow:
        0 1px 2px rgba(88, 62, 28, .08),
        0 0 0 1px rgba(176, 52, 44, .16),
        0 6px 18px -6px rgba(176, 52, 44, .4);
    }
    .arena-card-turn::before {
      content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 3px;
      background: linear-gradient(180deg, #c4453c, var(--cinnabar));
    }
    .arena-card-head { display: flex; align-items: center; gap: 6px; }
    .arena-dot { width: 8px; height: 8px; border-radius: 999px; flex: 0 0 auto; }
    /* One rule per side. The card has always emitted the red dot class, but only
       the black one was ever defined, so the red seat wore an 8px transparent
       circle and its head row started with a gap. */
    .arena-dot-red { background: var(--cinnabar); box-shadow: 0 0 0 2px rgba(176, 52, 44, .16); }
    .arena-dot-black { background: #2b2b2b; box-shadow: 0 0 0 2px rgba(43,43,43,.16); }
    .arena-dot-idle { background: var(--dsw-alias-state-idle-primary, #9ca3af); }
    .arena-dot-thinking { background: var(--dsw-alias-state-warn-primary, #f59e0b); animation: arena-pulse 1.1s ease-in-out infinite; }
    .arena-dot-error { background: var(--dsw-alias-state-error-primary, #ef4444); }
    .arena-dot-moved { background: var(--dsw-alias-state-success-primary, #22c55e); }
    @keyframes arena-pulse { 0%,100% { opacity: 1; } 50% { opacity: .35; } }
    .arena-player-name { font-weight: 600; font-size: 12.5px; color: var(--ink-strong); letter-spacing: .01em; }
    .arena-meta { color: var(--ink-soft); font-size: 11px; word-break: break-all; }
    .arena-badge {
      display: inline-block; padding: 1px 6px; border-radius: 4px;
      background: rgba(150, 120, 70, .10);
      color: var(--ink-body); font-size: 10px; letter-spacing: .04em;
    }
    .arena-badge-turn { background: var(--cinnabar); color: #fff8f2; }
    /* Tabular figures so the badge does not jitter as the number changes. */
    .arena-badge-clock {
      background: transparent; color: var(--ink-soft);
      font-variant-numeric: tabular-nums;
      box-shadow: inset 0 0 0 1px var(--rule-soft);
    }
    .arena-link {
      background: none; border: none; padding: 0; cursor: pointer; text-align: left;
      color: var(--cinnabar); font-size: 11px; font-family: inherit;
    }
    .arena-link:hover { text-decoration: underline; }

    /* ---- result banner ---- */
    .arena-result {
      display: flex; align-items: center; gap: 10px;
      padding: 10px 12px; border-radius: 8px;
      border: 1px solid var(--rule-soft);
      background: linear-gradient(135deg, rgba(176, 52, 44, .07), rgba(176, 52, 44, .015));
    }
    .arena-result-red { background: linear-gradient(135deg, rgba(176, 52, 44, .16), rgba(176, 52, 44, .03)); border-color: rgba(176, 52, 44, .38); }
    .arena-result-black { background: linear-gradient(135deg, rgba(43, 43, 43, .13), rgba(43, 43, 43, .025)); border-color: rgba(43, 43, 43, .32); }
    .arena-result-draw { background: linear-gradient(135deg, rgba(150, 120, 70, .13), rgba(150, 120, 70, .025)); }
    .arena-result-trophy { font-size: 22px; line-height: 1; }
    .arena-result-title { font-size: 15px; font-weight: 700; color: var(--ink-strong); letter-spacing: .02em; }
    .arena-result-reason { font-size: 11px; color: var(--ink-soft); }

    .arena-status {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 7px 10px; border-radius: 8px;
      background: rgba(150, 120, 70, .09);
      border: 1px solid var(--rule-soft);
      color: var(--ink-body);
      font-size: 12px; letter-spacing: .02em;
    }
    /* The same information is rendered twice: once as a wide strip above the
       board and once inline at the top of the side column. Immersive fullscreen
       swaps which one is visible, so exactly one must show at any time.
       Declared after .arena-status so it wins at equal specificity. */
    .arena-status-inline { display: none; }
    .arena-panel-fs .arena-status-wide { display: none; }
    .arena-panel-fs .arena-status-inline { display: flex; }

    /* ---- move list ---- */
    .arena-history { display: flex; flex-wrap: wrap; gap: 4px; max-height: 96px; overflow: auto; }
    .arena-move {
      cursor: pointer; transition: background 120ms ease, color 120ms ease;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10px;
      padding: 2px 5px; border-radius: 4px;
      background: rgba(150, 120, 70, .09);
      color: var(--ink-body);
      display: inline-flex; gap: 3px; align-items: center;
    }
    /* Red and black alternate down a real score sheet, so the two sides are told
       apart by tint rather than by a second row of furniture. */
    .arena-move-black { background: rgba(43, 43, 43, .07); color: #3a342c; }
    .arena-move-capture { box-shadow: inset 0 0 0 1px rgba(176, 52, 44, .45); }
    .arena-move-idx { opacity: .45; }
    .arena-move:hover { background: var(--cinnabar); color: #fff8f2; }
    .arena-move-preview { box-shadow: inset 0 0 0 1px var(--cinnabar); }
    /* The newest move is a printed seal, not just a hovered one. */
    .arena-move-latest {
      background: var(--cinnabar); color: #fff8f2; font-weight: 600;
      box-shadow: 0 1px 4px rgba(176, 52, 44, .35);
    }

    .arena-btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 5px;
      padding: 6px 13px; border-radius: 7px;
      border: 1px solid var(--rule);
      background: linear-gradient(180deg, var(--paper-raise), rgba(247, 241, 228, .9));
      color: var(--ink-body); cursor: pointer;
      font-size: 12px; font-family: inherit; letter-spacing: .02em;
      transition: background 140ms ease, border-color 140ms ease, box-shadow 140ms ease;
      box-shadow: 0 1px 0 rgba(255, 255, 255, .9) inset, 0 1px 2px rgba(88, 62, 28, .07);
    }
    .arena-btn:hover {
      background: linear-gradient(180deg, #fffdf8, #f3ebda);
      border-color: rgba(150, 120, 70, .38);
      color: var(--ink-strong);
    }
    .arena-btn:active { box-shadow: inset 0 1px 3px rgba(88, 62, 28, .16); }
    .arena-btn:disabled { opacity: .5; cursor: not-allowed; }
    /* 朱砂印: the one filled control on the sheet. */
    .arena-btn-primary {
      background: linear-gradient(180deg, #bd3f36, var(--cinnabar) 62%, #9c2c25);
      border-color: #8f2820;
      color: #fff8f2; font-weight: 600;
      box-shadow:
        0 1px 0 rgba(255, 220, 210, .35) inset,
        0 2px 5px rgba(140, 36, 28, .32);
    }
    /* The confirming button is the one place a filled red belongs: it is the
       irreversible action, and it should not look like its neighbours. */
    .arena-btn-danger {
      background: linear-gradient(180deg, #c2413a, #a52a24);
      border-color: #8f2820; color: #fff8f2; font-weight: 600;
    }
    .arena-btn-danger:hover { background: #b93c33; color: #fff8f2; }

    .arena-btn-primary:hover {
      background: linear-gradient(180deg, #c94a40, #b93c33 62%, #a53028);
      border-color: #8f2820;
      color: #fff8f2;
    }
    .arena-btn-row { display: flex; gap: 6px; flex-wrap: wrap; }

    .arena-field { display: flex; flex-direction: column; gap: 4px; }
    .arena-label { font-size: 11px; color: var(--ink-soft); letter-spacing: .04em; }
    .arena-select, .arena-input {
      /* Same trap as the match rows: 100% width plus padding plus a border
         overflows the column by 18px without border-box. */
      box-sizing: border-box;
      width: 100%; padding: 6px 8px; font-size: 12px; font-family: inherit;
      border-radius: 6px;
      border: 1px solid var(--rule);
      background: var(--paper-raise);
      color: var(--ink-strong);
      box-shadow: inset 0 1px 2px rgba(88, 62, 28, .06);
    }
    .arena-select:focus-visible, .arena-input:focus-visible {
      outline: 2px solid rgba(176, 52, 44, .5); outline-offset: -1px;
    }
    .arena-tabs { display: flex; gap: 4px; flex-wrap: wrap; }
    .arena-tab {
      padding: 4px 11px; font-size: 11px; cursor: pointer; font-family: inherit;
      border-radius: 6px;
      border: 1px solid var(--rule-soft);
      background: rgba(255, 253, 248, .6); color: var(--ink-body);
      transition: background 130ms ease, border-color 130ms ease, color 130ms ease;
    }
    .arena-tab:hover { background: rgba(150, 120, 70, .10); }
    .arena-tab-active {
      background: linear-gradient(180deg, #bd3f36, var(--cinnabar) 62%, #9c2c25);
      color: #fff8f2; font-weight: 600; border-color: #8f2820;
      box-shadow: 0 1px 3px rgba(140, 36, 28, .28);
    }
    .arena-rows {
      display: flex; flex-direction: column; gap: 4px;
      max-height: 120px; overflow-y: auto; overflow-x: hidden;
    }
    .arena-row {
      /* Without border-box this row is 100% + 24px of padding + 2px of border wide,
         and the scroll box clips exactly the right edge the remove control sits on. */
      box-sizing: border-box;
      display: flex; align-items: center; gap: 8px; padding: 6px 8px;
      border-radius: var(--dsw-radius-sm, 8px); cursor: pointer; text-align: left;
      border: 1px solid transparent; background: transparent; font-family: inherit; width: 100%;
      color: var(--dsw-alias-label-primary, #111);
    }
    .arena-row:hover { background: rgba(150, 120, 70, .09); }
    .arena-row-active { border-color: rgba(176, 52, 44, .45); background: rgba(176, 52, 44, .05); }

    /* The collapsed pill is 30px tall and drags by its body. */
    /* Decorative expand hint inside the pill: it must inherit the pill's own
       grab cursor and never look like a separate control. */

    .arena-toast {
      position: absolute; left: 50%; transform: translateX(-50%); top: 46px;
      padding: 6px 12px; border-radius: 7px;
      background: linear-gradient(180deg, #bd3f36, var(--cinnabar));
      color: #fff8f2; font-size: 11px; pointer-events: none;
      max-width: 90%; z-index: 5;
      box-shadow: 0 3px 10px rgba(140, 36, 28, .34);
    }
    .arena-empty { color: var(--ink-soft); font-size: 12px; padding: 14px 0; text-align: center; }
    .arena-err { color: var(--cinnabar); font-size: 11px; }

    @media (prefers-reduced-motion: reduce) {
      .arena-piece, .arena-fx-land, .arena-fx-capture, .arena-dot-thinking,
      .arena-piece-check { animation: none !important; transition: none !important; }
    }
    `

    /**
     * Emit the plugin stylesheet.
     *
     * Both root trees need it — the overlay renders the board, the sidebar row
     * renders the dock button — and they mount independently. Each mount gets
     * its own `<style>` element; identical sheets collapse in the cascade, so a
     * duplicate is harmless, and keeping it per-render means unmounting either
     * tree never strips styles the other still needs.
     */
    function Styles() {
      return h('style', { 'data-dsh-arena': STYLE_ID }, CSS)
    }

    /* ------------------------------------------------------------------ */
    /* new-match form                                                      */
    /* ------------------------------------------------------------------ */

    /**
     * Choose the initial model for a seat.
     *
     * Prefers the model the current session already runs, so the first choice
     * in the list is the one the user is actually using; falls back to the
     * deployment default, then to the first routable model.
     */
    function preferredModelIndex(options, catalog, preferred) {
      if (options.length === 0) return 0
      const wanted = preferred ?? catalog?.default ?? null
      if (wanted !== null && wanted !== undefined && typeof wanted.provider === 'string') {
        const index = options.findIndex(
          (option) => option.provider === wanted.provider && option.model === wanted.model,
        )
        if (index >= 0) return index
      }
      return 0
    }

    /**
     * Material each side has taken, as small carved discs.
     *
     * `history[].captured` records the side of the piece that was removed, so the
     * taker is the other side. Rendering it turns the move list into a score: two
     * spectators can see who is ahead without replaying the game.
     */
    function CapturedTray({ view, side, t }) {
      const taken = useMemo(() => {
        const list = []
        for (const entry of view.history ?? []) {
          if (entry === null || entry.captured === null || entry.captured === undefined) continue
          // The captured piece belonged to the side that did NOT move.
          if (entry.side === side) continue
          list.push(entry.captured)
        }
        return list
      }, [view.history, side])
      if (taken.length === 0) return null
      return h('div', { className: 'arena-tray', title: t('captured') },
        taken.map((piece, index) => h('span', {
          key: `${piece.s}${piece.t}${index}`,
          className: 'arena-tray-piece',
        }, renderCounter(piece.s, piece.t))))
    }

    /**
     * The reasoning levels one model offers, in provider order.
     *
     * A provider without a `reasoning` block does not expose the choice at all,
     * so callers must treat an empty list as "this model has no levels" rather
     * than "no levels selected".
     */
    function effortChoicesOf(option) {
      const reasoning = option?.reasoning ?? null
      if (reasoning === null || !Array.isArray(reasoning.efforts)) return []
      return reasoning.efforts.map((effort) => ({ id: effort.id, name: effort.name ?? effort.id }))
    }

    /** The label to show for a stored effort id, falling back to the raw id. */
    function effortNameOf(option, effortId) {
      if (effortId === undefined || effortId === null) return null
      const found = effortChoicesOf(option).find((effort) => effort.id === effortId)
      return found === undefined ? effortId : found.name
    }

    /**
     * The reasoning-level row for one seat.
     *
     * Rendered only for a model that offers levels: a provider without them would
     * otherwise show a dead control. The first chip means "follow whatever this
     * model defaults to", and leaving it selected preserves the pre-existing
     * behaviour: no effort is sent at all.
     *
     * That chip used to borrow the default's own name, which reads well until the
     * default happens to be one of the listed levels -- the row then shows the same
     * word twice, as if the same option were offered twice. It is named for what it
     * does now, with the resolved level beside it for information.
     */
    function EffortRow({ option, value, onPick, t }) {
      const choices = effortChoicesOf(option)
      if (choices.length === 0) return null
      const resolvedDefault = option.reasoning?.defaultEffort === undefined
        ? null
        : effortNameOf(option, option.reasoning.defaultEffort)
      const defaultLabel = resolvedDefault === null
        ? t('effortProviderDefault')
        : t('effortDefaultNamed').replace('{value}', resolvedDefault)
      return h('div', { className: 'arena-field' },
        h('span', { className: 'arena-label' }, t('effortLabel')),
        h('div', { className: 'arena-tabs' },
          [null, ...choices.map((effort) => effort.id)].map((id) => {
            const label = id === null
              ? defaultLabel
              : (choices.find((effort) => effort.id === id)?.name ?? id)
            const active = id === null ? value === null : value === id
            return h('button', {
              key: id ?? 'default',
              type: 'button',
              className: `arena-tab${active ? ' arena-tab-active' : ''}`,
              'aria-pressed': active,
              onClick: () => onPick(id),
            }, label)
          })))
    }

    function NewMatchForm({ catalog, workspaces, games, onCreate, onCancel, t }) {
      const options = useMemo(() => modelOptions(catalog), [catalog])
      // One game is not a choice: the control only appears once the arena can host
      // more than one, which keeps the form unchanged for a single-game install.
      const gameChoices = Array.isArray(games) ? games : []
      const [pickedGame, setPickedGame] = useState(null)
      const gameId = (() => {
        if (gameChoices.length === 0) return undefined
        const found = gameChoices.find((game) => game.id === pickedGame)
        return (found ?? gameChoices[0]).id
      })()
      // The slot hands us `t`, not the active language. Its own output tells us
      // which one is in force: a translated side name is Chinese or it is not.
      const isZh = /[\u4e00-\u9fff]/.test(t('red'))
      const gameLabel = (game) => (isZh ? game.title?.zh : game.title?.en)
        ?? game.title?.en ?? game.id
      // Each side decides for itself who sits there: a person or an agent. The old
      // three-way "mode" picker could not express an arbitrary pairing -- it only
      // restated what the two seats already say -- so the form has no mode at all.
      // Both seats start as AI: the usual game is a model playing a model, and the
      // human options are one click away on either side.
      const [redKind, setRedKind] = useState('ai')
      const [blackKind, setBlackKind] = useState('ai')
      // Same lesson as the workspace picker: `options` arrives asynchronously,
      // so a useState initializer would capture an empty list. `null` means "not
      // chosen yet — follow the default index", and the default is derived from
      // the catalog on every render.
      const [pickedRed, setPickedRed] = useState(null)
      const [pickedBlack, setPickedBlack] = useState(null)
      // `null` means "follow this model's own default", which is what a match got
      // before the choice existed: selecting a level is opt-in, so an untouched
      // form behaves exactly as it used to.
      const [redEffort, setRedEffort] = useState(null)
      const [blackEffort, setBlackEffort] = useState(null)
      const defaultRed = preferredModelIndex(options, catalog)
      const defaultBlack = options.length > 1
        ? Math.min(defaultRed + 1, options.length - 1)
        : defaultRed
      /** Clamp a pick into the current list, else use the default. */
      const seatIndex = (picked, fallback) => (picked !== null && picked >= 0 && picked < options.length
        ? picked
        : (fallback < options.length ? fallback : 0))
      const redPick = seatIndex(pickedRed, defaultRed)
      const blackPick = seatIndex(pickedBlack, defaultBlack)
      // Player sessions are real conversations, so they belong to a workspace.
      //
      // `workspaces` arrives asynchronously, so the choice cannot be captured in
      // a useState initializer: that would freeze the empty value from the first
      // render. `null` means "not chosen yet".
      //
      // The server's default is "most recently updated workspace", but creating a
      // match itself bumps that timestamp — so a bare default reinforces itself
      // and a user's earlier choice is never honoured. The remembered choice
      // takes priority, and it is written as soon as the user picks.
      const [pickedWorkspace, setPickedWorkspace] = useState(() => readRememberedWorkspace())
      const defaultWorkspaceId = workspaces?.defaultId ?? ''
      const availableWorkspaces = workspaces?.items ?? []
      // A pick that is not (or no longer) in the list falls back to the default.
      const workspaceId = pickedWorkspace !== null
        && availableWorkspaces.some((workspace) => workspace.id === pickedWorkspace)
        ? pickedWorkspace
        : defaultWorkspaceId
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)

      const redIsAi = redKind === 'ai'
      const blackIsAi = blackKind === 'ai'
      const needsWorkspace = redIsAi || blackIsAi

      const submit = useCallback(async () => {
        setBusy(true)
        setError(null)
        try {
          if (needsWorkspace && workspaceId !== '') rememberWorkspace(workspaceId)
          // `reasoningEffort` is omitted when unset so the provider keeps its own
          // default; `index.js` forwards it to `agent.model.select()` verbatim.
          const seat = (index, effort) => {
            const chosen = pick(options, index)
            return effort === null || chosen === null
              ? chosen
              : { ...chosen, reasoningEffort: effort }
          }
          await onCreate({
            // The roster decides which game is played; a single-game install sends
            // the same id it always did.
            ...(gameId === undefined ? {} : { gameId }),
            red: redIsAi ? { kind: 'ai', model: seat(redPick, redEffort) } : { kind: 'human' },
            black: blackIsAi ? { kind: 'ai', model: seat(blackPick, blackEffort) } : { kind: 'human' },
            ...(needsWorkspace && workspaceId !== '' ? { workspaceId } : {}),
            autoStart: true,
          })
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
        } finally {
          setBusy(false)
        }
      }, [blackEffort, blackIsAi, blackPick, gameId, needsWorkspace, onCreate, options, redEffort, redIsAi, redPick, workspaceId])

      const disabled = options.length === 0 || busy

      /**
       * Who plays one side, and -- when it is an agent -- which model it thinks with.
       *
       * Each seat carries its own choice; there is no global mode to keep in sync.
       */
      const seatField = (side, kind, setKind, pickValue, setPick, effort, setEffort) => {
        const sideLabel = side === 'red' ? t('chooseRed') : t('chooseBlack')
        return h('div', { className: 'arena-field' },
          h('span', { className: 'arena-label' }, sideLabel),
          h('div', { className: 'arena-tabs', role: 'radiogroup', 'aria-label': sideLabel },
            [['ai', t('kindAi')], ['human', t('kindHuman')]].map(([value, label]) => h('button', {
              key: value,
              type: 'button',
              role: 'radio',
              'aria-checked': kind === value,
              className: `arena-tab${kind === value ? ' arena-tab-active' : ''}`,
              onClick: () => setKind(value),
            }, label))),
          kind === 'ai' ? h(React.Fragment, null,
            h('select', {
              className: 'arena-select',
              'aria-label': `${sideLabel} · ${t('model')}`,
              value: pickValue,
              onChange: (event) => {
                setPick(Number(event.target.value))
                // Levels are per model; a level chosen for one may not exist on the
                // next, so return to that model's own default.
                setEffort(null)
              },
            }, options.map((option, index) => h('option', { key: `${option.provider}/${option.model}`, value: index }, option.label))),
            h(EffortRow, {
              option: options[pickValue],
              value: effort,
              onPick: setEffort,
              t,
            })) : null)
      }

      return h('div', { className: 'arena-body' },
        gameChoices.length > 1
          ? h('div', { className: 'arena-field' },
            h('span', { className: 'arena-label' }, t('chooseGame')),
            h('select', {
              className: 'arena-select',
              value: gameId,
              onChange: (event) => setPickedGame(event.target.value),
            }, gameChoices.map((game) => h('option', { key: game.id, value: game.id },
              gameLabel(game)))))
          : null,
        // Black sits at the top of the board, so the form lists Black first: the
        // form and the board should not disagree about who is where.
        seatField('black', blackKind, setBlackKind, blackPick, setPickedBlack, blackEffort, setBlackEffort),
        seatField('red', redKind, setRedKind, redPick, setPickedRed, redEffort, setRedEffort),
        // Player sessions land in this workspace as ordinary conversations, so
        // name it instead of letting the platform guess.
        needsWorkspace && availableWorkspaces.length > 0
          ? h('div', { className: 'arena-field' },
            h('span', { className: 'arena-label' }, t('workspaceLabel')),
            h('select', {
              className: 'arena-select',
              value: workspaceId,
              onChange: (event) => {
                setPickedWorkspace(event.target.value)
                // Remember immediately: opening the form again must reuse it.
                rememberWorkspace(event.target.value)
              },
            }, availableWorkspaces.map((workspace) => h('option', {
              key: workspace.id,
              value: workspace.id,
              title: workspace.path,
            }, workspace.title || workspace.path))),
            h('span', { className: 'arena-meta' }, t('workspaceHint')))
          : null,
        needsWorkspace && availableWorkspaces.length === 0
          ? h('div', { className: 'arena-err' }, t('noWorkspace'))
          : null,
        options.length === 0 ? h('div', { className: 'arena-empty' }, t('waitingStart')) : null,
        error === null ? null : h('div', { className: 'arena-err' }, error),
        h('div', { className: 'arena-btn-row' },
          h('button', {
            type: 'button',
            className: 'arena-btn arena-btn-primary',
            disabled: disabled || (needsWorkspace && availableWorkspaces.length === 0),
            onClick: () => { void submit() },
          }, busy ? t('loading') : t('start')),
          h('button', { type: 'button', className: 'arena-btn', onClick: onCancel }, t('cancel'))))
    }

    /** Read a model option safely. */
    function pick(options, index) {
      const option = options[index] ?? options[0]
      if (option === undefined) return MODEL_FALLBACK
      return { provider: option.provider, model: option.model }
    }

    /* ------------------------------------------------------------------ */
    /* match view                                                          */
    /* ------------------------------------------------------------------ */

    /** A prominent result banner; the outcome is the most important fact after a match. */
    function ResultBanner({ view, t }) {
      if (view.status !== 'finished' || view.result === null) return null
      const { winner, reason } = view.result
      const reasonText = {
        checkmate: t('reasonCheckmate'),
        stalemate: t('reasonStalemate'),
        repetition: t('reasonRepetition'),
        idle: t('reasonIdle'),
        resign: t('reasonResign'),
      }[reason] ?? reason
      const title = winner === 'draw'
        ? t('draw')
        : winner === 'red' ? t('winnerRed') : t('winnerBlack')
      const tone = winner === 'draw' ? 'draw' : winner
      return h('div', { className: `arena-result arena-result-${tone}` },
        h('span', { className: 'arena-result-trophy', 'aria-hidden': true },
          winner === 'draw' ? '⚖️' : '🏆'),
        h('div', { className: 'arena-grow' },
          h('div', { className: 'arena-result-title' }, title),
          h('div', { className: 'arena-result-reason' }, reasonText)))
    }

    /**
     * Seconds elapsed since `running` became true.
     *
     * An AI turn takes several seconds and the window only said "thinking", which
     * gave no sense of whether a model was working or wedged. The counter is reset
     * whenever the key changes, so every turn gets its own clock.
     */
    function useElapsedSeconds(running, key) {
      const [seconds, setSeconds] = useState(0)
      useEffect(() => {
        if (!running) { setSeconds(0); return undefined }
        const started = Date.now()
        setSeconds(0)
        const timer = window.setInterval(() => {
          setSeconds(Math.floor((Date.now() - started) / 1000))
        }, 1000)
        return () => { window.clearInterval(timer) }
      }, [running, key])
      return seconds
    }

    /** One participant card in the monitor column. */
    function PlayerCard({ player, view, onOpenSession, t }) {
      const isTurn = view.status === 'active' && view.turn === player.side
      // The clock only runs for a model that is actually working on its turn: a
      // human waiting to click is not "thinking".
      const thinking = isTurn && player.kind !== 'human'
      const elapsed = useElapsedSeconds(thinking, view.id + ':' + view.ply)
      // "Thinking" describes a model working, not a person about to click.
      const turnBadge = !isTurn
        ? null
        : player.kind === 'human' ? t('yourTurn') : t('thinking')
      // A default seat name echoes the side, so the localized label alone reads
      // better than "红方 · You". An empty name means "just call it the side".
      const sideLabel = player.side === 'red' ? t('red') : t('black')
      const rawName = typeof player.name === 'string' ? player.name.trim() : ''
      /* The coordinator names every unnamed AI seat "Red AI"/"Black AI", which only
         restates the side -- and does so in English inside a Chinese window, so
         "红方 · Red AI" was the result. The old guard only caught English names
         ('Red AI'.includes('红方') is false). A generated name is discarded now, and
         the model line below already says the seat is an AI. A name the user
         actually supplied is still kept. */
      const seatTitle = rawName === '' || DEFAULT_SEAT_NAMES.has(rawName) || rawName.includes(sideLabel)
        ? sideLabel
        : `${sideLabel} · ${rawName}`
      return h('div', { className: `arena-card${isTurn ? ' arena-card-turn' : ''}` },
        h('div', { className: 'arena-card-head' },
          h('span', { className: `arena-dot arena-dot-${player.side === 'red' ? 'red' : 'black'}` }),
          h('span', { className: 'arena-player-name' }, seatTitle),
          turnBadge === null
            ? null
            : h('span', { className: 'arena-badge arena-badge-turn' }, turnBadge),
          thinking && elapsed > 0
            ? h('span', { className: 'arena-badge arena-badge-clock' },
              `${elapsed}${t('secondsShort')}`)
            : null,
          player.inCheck ? h('span', { className: 'arena-badge' }, t('check')) : null),
        h('div', { className: 'arena-meta' },
          player.kind === 'human' ? t('human') : `${t('ai')} · ${describePlayer(player, view, t)}`),
        player.model === null || player.model === undefined
          ? null
          : h('div', { className: 'arena-meta' },
            `${t('model')}: ${player.model.provider}/${player.model.model}`
            // The stored id is exactly what `select()` recorded. The catalog is not
            // available here, and the ids are short and meaningful ("high", "xhigh").
            + (player.model.reasoningEffort === undefined || player.model.reasoningEffort === null
              ? ''
              : ` · ${t('effortLabel')} ${player.model.reasoningEffort}`)),
        h(CapturedTray, { view, side: player.side, t }),
        player.sessionId === null || player.sessionId === undefined
          ? null
          : h('button', {
            type: 'button',
            className: 'arena-link',
            onClick: () => onOpenSession(player.sessionId),
            title: player.sessionId,
          }, `${t('openSession')} →`))
    }

    /**
     * The move list.
     *
     * Hovering or focusing an entry previews that position on the board, so the
     * list doubles as a replay control instead of being decorative text.
     */
    function MoveList({ view, t, onPreview, previewSeq }) {
      const moves = view.history
      return h('div', { className: 'arena-card' },
        h('div', { className: 'arena-card-head' },
          h('span', { className: 'arena-player-name' }, t('historyTitle')),
          h('span', { className: 'arena-badge' }, `${moves.length} ${t('moveCount')}`),
          onPreview === undefined
            ? null
            : h('span', { className: 'arena-meta', style: { marginLeft: 'auto' } }, t('replayHint'))),
        moves.length === 0
          ? h('div', { className: 'arena-meta' }, t('noMoves'))
          : h('div', { className: 'arena-history', onMouseLeave: () => onPreview?.(null) },
            moves.map((entry) => h('span', {
              key: entry.seq,
              className: `arena-move${entry.side === 'black' ? ' arena-move-black' : ''}${
                entry.captured ? ' arena-move-capture' : ''}${
                previewSeq === entry.seq ? ' arena-move-preview' : ''}${
                entry.seq === moves[moves.length - 1]?.seq ? ' arena-move-latest' : ''}`,
              title: `${entry.side === 'red' ? t('red') : t('black')} ${entry.text}${
                entry.captured ? ` · ${t('captured')}` : ''}`,
              onMouseEnter: () => onPreview?.(entry.seq),
              onFocus: () => onPreview?.(entry.seq),
              tabIndex: onPreview === undefined ? -1 : 0,
            },
            h('span', { className: 'arena-move-idx' }, String(entry.seq)),
            entry.text))))
    }

    /**
     * Rebuild the board as it stood after `seq` moves by replaying the move
     * list from the server. The authoritative position stays on the
     * coordinator; this is a read-only preview and never feeds back.
     */
    function boardAt(view, seq) {
      if (seq === null || seq === undefined) return { board: view.board, lastMove: null }
      if (!Array.isArray(view.startBoard) || !Array.isArray(view.history)) {
        return { board: view.board, lastMove: null }
      }
      const board = view.startBoard.map((piece) => (piece === null ? null : { ...piece }))
      let lastMove = null
      for (const entry of view.history) {
        if (entry.seq > seq) break
        const from = squareCoords(entry.from)
        const to = squareCoords(entry.to)
        // Older history entries carry only notation; they cannot be replayed,
        // so stop there and show the live board instead of a wrong one.
        if (from === null || to === null) return { board: view.board, lastMove: null }
        board[to.y * 9 + to.x] = board[from.y * 9 + from.x]
        board[from.y * 9 + from.x] = null
        lastMove = entry
      }
      return { board, lastMove }
    }

    function MatchView({
      view, onMove, onOpenSession, onAbort, onResign, onIllegal, t,
      onOpenMatches, boardOverlay, matchCount,
    }) {
      const sides = humanSides(view)
      const humanTurn = view.status === 'active' && sides.includes(view.turn)
      const [previewSeq, setPreviewSeq] = useState(null)
      // The outcome is a notice, not furniture. It sits over the board until the
      // spectator acknowledges it, and that acknowledgement belongs to THIS match:
      // switching matches brings the notice back for the newly shown one.
      const [resultClosed, setResultClosed] = useState(null)
      // Which destructive action is waiting for confirmation. Reset when the match
      // changes, so a half-armed button never carries into another game.
      const [confirming, setConfirming] = useState(null)
      useEffect(() => {
        setResultClosed(null)
        setConfirming(null)
      }, [view.id])
      // A new position invalidates a preview, so the board never shows a stale
      // historical frame while the live game moves on.
      useEffect(() => {
        setPreviewSeq(null)
      }, [view.ply, view.status])

      const preview = previewSeq === null ? null : boardAt(view, previewSeq)
      const shownBoard = preview === null ? view.board : preview.board
      const { selected, onSelect } = useBoardSelection({
        board: shownBoard,
        legalMoves: view.legalMoves,
        turn: view.turn,
        mySides: sides,
        onMove,
        onIllegal,
      })

      // Bumped whenever the player clicks a square their piece could reach but may
      // not play; cleared by a timer so the strip goes away on its own.
      const [refused, setRefused] = useState(0)
      useEffect(() => {
        if (refused === 0) return undefined
        const timer = window.setTimeout(() => setRefused(0), 2200)
        return () => window.clearTimeout(timer)
      }, [refused])

      /* A check is announced when it happens, not for as long as it lasts.
         A banner that stays until the player moves reads as a stuck control -- the
         card already carries a permanent 「将军」 badge, so the transient line only has
         to draw the eye once. */
      const [checkNotice, setCheckNotice] = useState(false)
      const myCheckRef = useRef(false)

      // Animation state derived from the board itself, so a replay or a fresh
      // load does not fire spurious bursts.
      const fx = useMoveEffects(shownBoard)
      // Sound follows the match snapshot, not the animation hook: the snapshot
      // knows whether a piece was taken and whether the move gave check.
      useMoveSound(view)
      const lastMove = preview === null
        ? (view.history.length > 0 ? view.history[view.history.length - 1] : null)
        : preview.lastMove

      const turnLabel = view.turn === 'red' ? t('red') : view.turn === 'black' ? t('black') : '—'

      // The side whose king is attacked, and whether that side is the player's own.
      // A check against the opponent is worth knowing, but it is not a warning about
      // the move you are about to make.
      const checkingPlayer = (view.players ?? []).find((player) => player.inCheck === true) ?? null
      const myCheck = checkingPlayer !== null && humanTurn
        && sides.includes(checkingPlayer.side)

      // Arm the announcement whenever this side becomes checked, and clear it after a
      // few seconds. A session that opens already in check announces once.
      useEffect(() => {
        const was = myCheckRef.current
        myCheckRef.current = myCheck
        if (!myCheck) {
          setCheckNotice(false)
          return undefined
        }
        // Re-announce only on the transition, not on every render while it holds.
        if (was) return undefined
        setCheckNotice(true)
        const timer = window.setTimeout(() => setCheckNotice(false), 2600)
        return () => window.clearTimeout(timer)
      }, [myCheck])

      /* One line answers both questions: "why did nothing happen" and "you are being
         checked". A refused click wins when both apply, because it is the more immediate
         thing and it is the one the player just caused. */
      const notice = refused !== 0
        ? h('div', { className: 'arena-notice', role: 'status' }, t('forbidHint'))
        : checkNotice
          ? h('div', { className: 'arena-notice arena-notice-check', role: 'status' },
            t('inCheckHint'))
          : null

      // One headline and one hint: repeating "进行中" on both ends wastes the row.
      const headline = view.status === 'active'
        ? `${t('turnIndicator')}：${turnLabel}`
        : view.status === 'finished' ? t('matchOver') : t('inProgress')
      const hint = view.status === 'active'
        ? (humanTurn ? t('yourTurn') : t('waiting'))
        : view.status === 'finished' ? describeOutcome(view, t) : t('aborted')

      const onRefused = () => setRefused((value) => value + 1)

      const resultOverlay = view.status === 'finished' && view.result !== null && resultClosed !== view.id
        ? h('div', {
          className: 'arena-overlay arena-overlay-result',
          role: 'button',
          tabIndex: 0,
          title: t('dismissHint'),
          onClick: () => setResultClosed(view.id),
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') setResultClosed(view.id)
          },
        },
        h('div', { className: 'arena-overlay-card' },
          h(ResultBanner, { view, t }),
          h('div', { className: 'arena-overlay-hint' }, t('dismissHint'))))
        : null

      // The turn strip lives above the board in the window, but immersive mode
      // hides it to give the board the height. Render it in the side column
      // instead so the information is never lost.
      const statusStrip = h('div', { className: 'arena-status arena-status-inline' },
        h('span', null, headline),
        h('span', { className: 'arena-badge' }, hint))

      return h('div', { className: 'arena-body' },
        h('div', { className: 'arena-status arena-status-wide' },
          h('span', null, headline),
          h('span', { className: 'arena-badge' }, hint)),
        h('div', { className: 'arena-main' },
          h('div', { className: 'arena-board-col' },
            h('div', { className: 'arena-board-stage' },
            h(Board, {
              board: shownBoard,
              legalMoves: view.legalMoves,
              interactive: humanTurn && preview === null,
              selected,
              onSelect,
              label: t('boardAria'),
              lastMove,
              animating: fx.key !== 0,
              fx,
              // The server marks the side whose king is attacked; no client-side
              // re-derivation can drift from the rules module. At most one side can
              // be in check at a time.
              checkSide: checkingPlayer?.side ?? null,
              blockedMoves: view.blockedMoves,
              inCheck: myCheck,
              onRefused,
            }),
            notice,
            resultOverlay,
            boardOverlay === undefined ? null : boardOverlay),
            h('div', { className: 'arena-meta arena-legend', style: { textAlign: 'center' } }, t('boardLegend'))),
          h('div', { className: 'arena-side' },
            statusStrip,
            view.players.map((player) => h(PlayerCard, {
              key: player.side,
              player,
              view,
              onOpenSession,
              t,
            })),
            h(MoveList, {
              view,
              t,
              onPreview: setPreviewSeq,
              previewSeq,
            }),
            h('div', { className: 'arena-btn-row' },
              onOpenMatches === undefined
                ? null
                : h('button', {
                  type: 'button',
                  className: 'arena-btn',
                  onClick: onOpenMatches,
                }, matchCount === undefined || matchCount === null || matchCount < 2
                  ? t('matchListTitle')
                  : `${t('matchListTitle')} · ${matchCount}`),
              view.status === 'active'
                ? h('button', {
                  type: 'button',
                  className: 'arena-btn',
                  onClick: () => onAbort(view.id),
                }, t('abortMatch'))
                : null,
              view.status === 'active' && sides.length > 0
                ? (confirming === 'resign'
                  ? h(React.Fragment, null,
                    h('span', { className: 'arena-meta' }, t('resignConfirm')),
                    h('button', {
                      type: 'button',
                      className: 'arena-btn arena-btn-danger',
                      autoFocus: true,
                      onClick: () => {
                        setConfirming(null)
                        onResign(view.id, sides[0])
                      },
                    }, t('resignConfirmYes')),
                    h('button', {
                      type: 'button',
                      className: 'arena-btn',
                      onClick: () => setConfirming(null),
                    }, t('resignConfirmNo')))
                  : h('button', {
                    type: 'button',
                    className: 'arena-btn',
                    onClick: () => setConfirming('resign'),
                  }, t('resign')))
                : null))))
    }

    /**
     * Default seat names the coordinator invents.
     *
     * They restate the side ("Red AI"), so they identify nothing: two AI-vs-AI
     * matches would read the same. A seat carrying one of these is treated as
     * unnamed.
     */
    const DEFAULT_SEAT_NAMES = new Set(['Red AI', 'Black AI'])

    /** Fits the usual model ids whole (deepseek-v4.1-flash is 20) on one row. */
    const SEAT_LABEL_MAX = 20

    /** Shorten a label, keeping the full value reachable through `title`. */
    function shortenSeat(label) {
      return label.length > SEAT_LABEL_MAX ? `${label.slice(0, SEAT_LABEL_MAX - 1)}…` : label
    }

    /**
     * One seat as the match list should name it.
     *
     * The list exists to tell matches apart, and what distinguishes two AI-vs-AI
     * matches is which models played. A human seat has no name at all -- the form
     * never collects one -- so it says "真人" rather than rendering an empty gap
     * beside "vs".
     *
     * @param {object} player one row of `match.players`
     * @param {Function} t localizer
     * @returns {string} a short label, never empty
     */
    function seatLabel(player, t) {
      const name = typeof player?.name === 'string' ? player.name.trim() : ''
      // A name the user actually supplied beats any generated one.
      if (name !== '' && !DEFAULT_SEAT_NAMES.has(name)) return name
      if (player?.kind === 'human') return t('human')
      const modelId = player?.model?.model
      if (typeof modelId === 'string' && modelId !== '') {
        // "workbuddy/glm-5.3-flash" -> "glm-5.3-flash": the tail identifies the model.
        const tail = modelId.slice(modelId.lastIndexOf('/') + 1)
        if (tail !== '') return tail
      }
      return t('ai')
    }

    /**
     * The "red vs black" headline for one match.
     *
     * Falls back to the game title rather than an empty string if a snapshot ever
     * arrives without seats.
     */
    function matchupTitle(match, t) {
      const players = Array.isArray(match?.players) ? match.players : []
      if (players.length === 0) return match?.gameTitle?.zh ?? t('title')
      return players.map((player) => shortenSeat(seatLabel(player, t))).join(' vs ')
    }

    /** Dot class for a participant's current state. */
    function dotClass(player, view) {
      if (player.status === 'error') return 'error'
      if (view.status === 'active' && view.turn === player.side) {
        return player.kind === 'ai' ? 'thinking' : 'moved'
      }
      if (player.status === 'thinking') return 'thinking'
      if (player.status === 'moved') return 'moved'
      return 'idle'
    }

    /* ------------------------------------------------------------------ */
    /* the floating window                                                 */
    /* ------------------------------------------------------------------ */

    function ArenaWindow({ onOpenSession, t }) {
      const panelRef = useRef(null)
      const dragRef = useRef(null)

      // The arena is a side activity: every page load starts closed at its
      // default geometry, never restoring a board the user did not ask for.
      const restored = null
      const positionRef = useRef(null)
      // Two independent positions. The expanded window and the small pill are
      // different sizes and live in different places on purpose: dragging the
      // window must not move the pill, and vice versa, so each is remembered
      // separately and restored to where the user left it.
      const [position, setPosition] = useState(() => {
        const width = PANEL_WIDTH
        const stored = restored?.panel
        if (stored !== null && stored !== undefined) {
          // A stored position may predate a width change, so clamp it against
          // the panel's current footprint instead of trusting it verbatim.
          return clampPosition(stored.x, stored.y, width, PANEL_MIN_HEIGHT)
        }
        return defaultPosition(width)
      })
      const [fullscreen, setFullscreen] = useState(false)
      // Visibility is owned by the ARENA_STORE, which the sidebar entry toggles:
      // the sidebar and this overlay are separate slot trees, so one small store
      // is the seam. It starts closed, so DSH startup never opens a board.
      const [visible, setVisible] = useState(() => ARENA_STORE.get())
      useEffect(() => ARENA_STORE.subscribe(() => setVisible(ARENA_STORE.get())), [])

      const [matches, setMatches] = useState([])
      // The games this arena can host, from the same state poll. A single-game
      // install gets a one-entry list and the form renders exactly as before.
      const [games, setGames] = useState([])
      const [selectedId, setSelectedId] = useState(null)
      const [creating, setCreating] = useState(false)
      const [catalog, setCatalog] = useState(null)
      const [workspaces, setWorkspaces] = useState(null)
      const [error, setError] = useState(null)
      const [loading, setLoading] = useState(true)
      // Which panel is covering the board, if any. Nothing in the layout depends
      // on it: the panels float over the board precisely so the board never
      // changes size when one opens.
      const [boardPanel, setBoardPanel] = useState(null)

      /** Show a transient message in the window's toast strip. */
      const flash = useCallback((message) => {
        setError(message)
        window.setTimeout(() => setError((current) => (current === message ? null : current)), 4000)
      }, [])

      // Mirror the latest positions for effects that must not re-subscribe.
      positionRef.current = position

      /**
       * A no-op kept as the single place state would be persisted.
       *
       * Window geometry is intentionally not remembered: the arena opens closed
       * at its default place on every page load, so nothing here needs saving.
       * Keeping the call sites makes that decision explicit rather than leaving
       * scattered writes that suggest persistence exists.
       */
      const persist = useCallback(() => {}, [])

      /** Reload match state; the window is a pure subscriber. */
      const refresh = useCallback(async () => {
        try {
          const payload = await api(ROUTES.state, {}, t)
          setMatches(Array.isArray(payload.matches) ? payload.matches : [])
          if (Array.isArray(payload.games)) setGames(payload.games)
          setError(null)
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
        } finally {
          setLoading(false)
        }
      }, [])

      useEffect(() => {
        void refresh()
        const timer = setInterval(() => { void refresh() }, POLL_MS)
        return () => clearInterval(timer)
      }, [refresh])

      // Keep the panel reachable whenever the viewport or the panel's own size
      // changes. Measuring the real element matters: the panel grows and shrinks
      // with its content (board vs. form, one match vs. many), and clamping
      // against a guessed size left the title bar off-screen.
      //
      // Re-subscribed when the rendered surface changes: while collapsed the
      // pill replaces the panel, so there is no panel node to observe. Without
      // re-running on expand, the panel appeared at the pill's corner position
      // (clipped) and only snapped into view on the first drag.
      useLayoutEffect(() => {
        // Immersive mode spans the viewport, so the panel's measured rect is the
        // whole screen. Clamping the windowed position against THAT geometry pins
        // it to the top-left corner (maxX collapses to the margin, maxY collapses
        // to the caption bound), and exiting fullscreen then restores a window
        // that was silently relocated. Nothing needs repairing while the panel
        // fills the screen, so the windowed position is left untouched.
        if (fullscreen) return undefined
        const repair = () => reclampIntoView(panelRef.current, positionRef.current, setPosition)
        window.addEventListener('resize', repair)
        const node = panelRef.current
        let observer
        if (node !== null && typeof ResizeObserver === 'function') {
          observer = new ResizeObserver(repair)
          observer.observe(node)
        }
        // Correct immediately on mount/expand, before the browser paints the
        // wrong corner.
        repair()
        return () => {
          window.removeEventListener('resize', repair)
          observer?.disconnect()
        }
      }, [fullscreen])

      const selected = useMemo(
        () => matches.find((match) => match.id === selectedId) ?? matches[0] ?? null,
        [matches, selectedId],
      )

      const startDrag = useCallback((event) => beginDrag(event, dragRef, panelRef), [])
      const dragMove = useCallback((event) => moveDrag(event, dragRef, panelRef, setPosition), [])
      const endDrag = useCallback((event) => endDragWith(event, dragRef, () => persist({ position })), [persist, position])

      const onCreate = useCallback(async (request) => {
        const payload = await api(ROUTES.create, { method: 'POST', body: request }, t)
        setCreating(false)
        if (payload.match !== undefined) setSelectedId(payload.match.id)
        await refresh()
        return payload.match
      }, [refresh])

      const onMove = useCallback(async (from, to) => {
        if (selected === null) return
        const side = selected.status === 'active' ? selected.turn : null
        if (side === null) return
        try {
          const payload = await api(ROUTES.move, {
            method: 'POST',
            body: { matchId: selected.id, side, from, to },
          }, t)
          if (payload.match !== undefined) {
            setMatches((current) => current.map((match) => (match.id === payload.match.id ? payload.match : match)))
          }
          setError(null)
        } catch (failure) {
          flash(failure instanceof Error ? failure.message : String(failure))
        }
      }, [flash, selected])

      const onIllegal = useCallback((candidate) => {
        flash(`${candidate}: ${t('illegalMove')}`)
      }, [flash, t])

      const onForget = useCallback(async (matchId) => {
        try {
          await api(ROUTES.forget, { method: 'POST', body: { matchId } }, t)
          setSelectedId(null)
          await refresh()
        } catch (failure) {
          flash(failure instanceof Error ? failure.message : String(failure))
        }
      }, [flash, refresh])

      const onAbort = useCallback(async (matchId) => {
        try {
          await api(ROUTES.abort, { method: 'POST', body: { matchId } }, t)
          await refresh()
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
        }
      }, [refresh])

      const onResign = useCallback(async (matchId, side) => {
        try {
          await api(ROUTES.resign, { method: 'POST', body: { matchId, side } }, t)
          await refresh()
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
        }
      }, [refresh])

      const toggleFullscreen = useCallback(() => {
        setFullscreen((current) => {
          const next = !current
          persist({ fullscreen: next })
          return next
        })
      }, [persist])

      /**
       * Put the window back at its default place.
       *
       * A last-resort recovery: if the panel was ever left somewhere unusable
       * (a stale stored position, a viewport shrink), this restores a known-good
       * location without needing the title bar, which may be off-screen.
       */
      const recentre = useCallback(() => {
        const node = panelRef.current
        const width = node?.offsetWidth ?? PANEL_WIDTH
        const height = node?.offsetHeight ?? PANEL_MIN_HEIGHT
        const next = defaultPosition(width)
        setPosition(next)
        persist({ position: next })
      }, [persist])

      // Escape leaves immersive mode, and recentres a window that has drifted
      // out of reach. Bound on the window so it works even when nothing inside
      // the panel holds focus.
      useEffect(() => {
        const onKeyDown = (event) => {
          if (event.key !== 'Escape') return
          if (fullscreen) {
            event.stopPropagation()
            setFullscreen(false)
            persist({ fullscreen: false })
            return
          }
          const node = panelRef.current
          if (node === null) return
          const rect = node.getBoundingClientRect()
          const offScreen = rect.top < 0 || rect.left < 0
            || rect.top > window.innerHeight - 40
            || rect.left > window.innerWidth - 40
          if (offScreen) recentre()
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
      }, [fullscreen, persist, recentre])

      const openCatalogOnce = useCallback(async () => {
        if (catalog !== null) return
        try {
          const payload = await api(ROUTES.models, {}, t)
          setCatalog(payload.catalog ?? null)
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure))
        }
        try {
          const payload = await api(ROUTES.workspaces, {}, t)
          setWorkspaces({
            items: Array.isArray(payload.workspaces) ? payload.workspaces : [],
            defaultId: payload.defaultId ?? '',
          })
        } catch (failure) {
          setWorkspaces({ items: [], defaultId: '' })
        }
      }, [catalog])

      // The sidebar entry owns opening: it flips ARENA_STORE, which this overlay
      // subscribes to. Opening always starts from the default geometry so a new
      // look never inherits a previous drag.
      useEffect(() => {
        if (!visible) return undefined
        setPosition(defaultPosition(PANEL_WIDTH))
        return undefined
      }, [visible])

      // The form is what opens when there is no match, so its model and workspace lists
      // load on open rather than waiting for a click that no longer happens.
      useEffect(() => {
        if (!visible || loading || matches.length > 0) return
        void openCatalogOnce()
      }, [visible, loading, matches.length, openCatalogOnce])

      // Closed means nothing is rendered at all. Placed after every hook so the
      // hook order stays stable across renders; the sidebar entry is the only
      // way back in, so no launcher is kept on screen.
      if (!visible) return null

      const panelStyle = fullscreen
        ? undefined
        : {
          left: position.x,
          top: position.y,
          position: 'fixed',
          // The stylesheet caps the panel at (100vh - 40px), which measures the
          // viewport and ignores where the panel actually starts. A long match --
          // more than a couple of entries in the list, or a tall side column --
          // therefore pushed the bottom of the board past the screen edge. The cap
          // here is the space actually left below the title bar.
          maxHeight: `calc(100vh - ${position.y}px - 16px)`,
        }

      const matchRow = (match, onPicked) => h('div', {
        key: match.id,
        className: `arena-row${selected !== null && selected.id === match.id ? ' arena-row-active' : ''}`,
        onClick: () => {
          setSelectedId(match.id)
          if (onPicked !== undefined) onPicked()
        },
        role: 'button',
        tabIndex: 0,
        onKeyDown: (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          setSelectedId(match.id)
          if (onPicked !== undefined) onPicked()
        },
      },
      h('span', {
        className: `arena-dot arena-dot-${match.status === 'active' ? 'thinking' : match.status === 'finished' ? 'moved' : 'idle'}`,
      }),
      h('span', { className: 'arena-grow' },
        h('div', {
          className: 'arena-player-name',
          // The shortened form is what fits; the tooltip carries the full names.
          title: (Array.isArray(match.players) ? match.players : [])
            .map((player) => seatLabel(player, t)).join(' vs '),
        }, matchupTitle(match, t)),
        h('div', { className: 'arena-meta' }, describeOutcome(match, t))),
      match.status === 'active'
        ? null
        : h('button', {
          type: 'button',
          className: 'arena-icon-btn',
          title: t('removeMatch'),
          onClick: (event) => {
            event.stopPropagation()
            void onForget(match.id)
          },
        }, '✕'))

      /**
       * The match list, drawn over the board instead of above it.
       *
       * In flow it cost a fixed strip of board height, and that strip had to be
       * guessed whether or not any list was showing. Floating it removes the
       * guess entirely.
       */
      const matchesOverlay = boardPanel !== 'matches'
        ? null
        : h('div', {
          className: 'arena-overlay arena-overlay-panel',
          role: 'button',
          tabIndex: 0,
          title: t('dismissHint'),
          onClick: () => setBoardPanel(null),
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') setBoardPanel(null)
          },
        },
        h('div', {
          className: 'arena-overlay-card arena-matches-card',
          onClick: (event) => event.stopPropagation(),
          role: 'presentation',
        },
        h('div', { className: 'arena-card-head' },
          h('span', { className: 'arena-player-name' }, t('matchListTitle')),
          h('span', { className: 'arena-badge' }, String(matches.length))),
        matches.length === 0
          ? h('div', { className: 'arena-meta' }, t('matchesEmpty'))
          : h('div', { className: 'arena-rows' },
            matches.map((match) => matchRow(match, () => setBoardPanel(null))))))

      // No empty screen. With no match to show, the form IS the panel's content; an
      // empty page whose only element was another 新对局 button repeated the one in the
      // title bar, and two buttons that do the same thing is one too many.
      const bodyContent = selected === null
        ? null
        : h(MatchView, {
          view: selected,
          onMove,
          onOpenSession,
          onAbort,
          onResign,
          onIllegal,
          t,
          // The board is the only place a panel may cover, so MatchView owns the
          // slot and the window only supplies its contents.
          onOpenMatches: () => setBoardPanel('matches'),
          boardOverlay: matchesOverlay,
          matchCount: matches.length,
        })

      const inner = loading
        ? h('div', { className: 'arena-body' }, h('div', { className: 'arena-empty' }, t('loading')))
        : creating || matches.length === 0
          ? h(NewMatchForm, {
            catalog,
            workspaces,
            games,
            onCreate,
            onCancel: () => {
              setCreating(false)
              // With no match to fall back to, 取消 closes the panel instead of
              // landing on a screen that was removed for being pointless.
              if (matches.length === 0) ARENA_STORE.set(false)
            },
            t,
          })
          : bodyContent

      return h(React.Fragment, null,
        h(Styles),
        h('div', {
          ref: panelRef,
          className: `arena-root arena-panel${fullscreen ? ' arena-panel-fs' : ''}`,
          style: panelStyle,
          role: 'dialog',
          'aria-label': t('title'),
        },
        h('div', {
          className: `arena-drag${fullscreen ? ' arena-drag-static' : ''}`,
          onPointerDown: fullscreen ? undefined : startDrag,
          onPointerMove: fullscreen ? undefined : dragMove,
          onPointerUp: fullscreen ? undefined : endDrag,
          onPointerCancel: fullscreen ? undefined : endDrag,
        },
        h('span', { className: 'arena-title' }, t('title')),
        h('div', { className: 'arena-bar-group' },
        h('button', {
          type: 'button',
          className: 'arena-bar-btn arena-bar-primary',
          title: t('newMatch'),
          onClick: () => { setCreating(true); setBoardPanel(null); void openCatalogOnce() },
        },
        h('span', { className: 'arena-bar-glyph', 'aria-hidden': true }, '＋'),
        h('span', { className: 'arena-bar-label' }, t('newMatch'))),
        h('button', {
          type: 'button',
          className: 'arena-bar-btn',
          title: fullscreen ? t('exitFullscreen') : t('fullscreen'),
          'aria-label': fullscreen ? t('exitFullscreen') : t('fullscreen'),
          onClick: toggleFullscreen,
        }, h('span', { className: 'arena-bar-glyph', 'aria-hidden': true }, fullscreen ? '⤡' : '⤢')),
        h('button', {
          type: 'button',
          className: 'arena-bar-btn',
          title: t('close'),
          'aria-label': t('close'),
          onClick: () => {
            // Closing restores the default layout; the sidebar entry is the one
            // place that reopens it, so no floating launcher is needed.
            ARENA_STORE.set(false)
            setFullscreen(false)
            setPosition(defaultPosition(PANEL_WIDTH))
          },
        }, h('span', { className: 'arena-bar-glyph', 'aria-hidden': true }, '✕')))),
        error === null ? null : h('div', { className: 'arena-toast' }, error),
        inner))
    }

    /* ------------------------------------------------------------------ */
    /* plugin registration                                                 */
    /* ------------------------------------------------------------------ */

    /**
     * The arena's sidebar glyph: a xiangqi piece.
     *
     * A round counter with an inner ring is what the game actually looks like,
     * and it stays legible at 16-18px. Earlier attempts at drawing a board (a
     * lattice, palace diagonals, a river band) collapsed into noise at this size
     * and read as a window or a close button.
     *
     * The render size is passed in so the standard and compact styles can match
     * the host's own footer glyphs (16px) and rail glyphs (18px).
     */
    function ArenaGlyph({ size = 16 }) {
      return h('svg', {
        viewBox: '0 0 16 16', width: size, height: size,
        fill: 'none', stroke: 'currentColor', 'stroke-width': 1.2,
        'aria-hidden': true,
      },
      h('circle', { cx: 8, cy: 8, r: 6.2 }),
      h('circle', { cx: 8, cy: 8, r: 3.3 }))
    }

    /**
     * Locate the sidebar's account row: the trigger row inside the settings area.
     *
     * The compact entry is portalled beside the account name, matching the
     * reference plugin. The host renders hashed class names, so the row is found
     * by substring match and re-checked briefly while the sidebar lays out.
     */
    const ACCOUNT_ROW_SELECTOR = '[class*="settingsArea"] [class*="triggerRow"]'

    function findAccountRow() {
      if (typeof document === 'undefined') return null
      for (const row of document.querySelectorAll(ACCOUNT_ROW_SELECTOR)) {
        if (typeof row.getClientRects !== 'function' || row.getClientRects().length > 0) return row
      }
      return null
    }

    /** Track the account row element, retrying briefly after mount. */
    function useAccountRow(active) {
      const [row, setRow] = useState(null)
      useEffect(() => {
        if (!active) { setRow(null); return undefined }
        let attempt = 0
        let timer
        const probe = () => {
          const found = findAccountRow()
          if (found !== null) { setRow(found); return }
          attempt += 1
          if (attempt < 40) timer = window.setTimeout(probe, 50)
        }
        probe()
        return () => { if (timer !== undefined) window.clearTimeout(timer) }
      }, [active])
      return row
    }

    /**
     * The sidebar entry that opens and closes the arena.
     *
     * Standard: a labelled row in the sidebar footer, matching the host's own
     * footer actions. Compact: the same button portalled into the account row on
     * the right, which is where the reference plugin puts its compact entry, so
     * the icon sits with the other small controls instead of alone in the lane.
     */
    function ArenaDockButton({ wide, t }) {
      const [, forceRender] = useState(0)
      const open = ARENA_STORE.get()
      const compact = ARENA_STORE.getEntryStyle() === ENTRY_STYLE.compact
      useEffect(() => ARENA_STORE.subscribe(() => forceRender((value) => value + 1)), [])
      const onToggle = useCallback(() => ARENA_STORE.toggle(), [])
      const label = open ? t('dockClose') : t('dockOpen')
      const accountRow = useAccountRow(compact)

      if (compact) {
        // Wait for the row: rendering a stray icon in the footer lane first would
        // make it jump across the sidebar once the portal target appears.
        if (accountRow === null) return h(React.Fragment, null, h(Styles))
        return h(React.Fragment, null,
          h(Styles),
          ReactDOM.createPortal(
            h('div', { className: 'arena-account-entry' },
              h('button', {
                type: 'button',
                className: 'arena-account-button',
                onClick: onToggle,
                title: label,
                'aria-label': label,
                'aria-pressed': open,
              }, h('span', { className: 'arena-account-glyph' }, h(ArenaGlyph, { size: 18 })))),
            accountRow,
          ))
      }

      // Standard: a labelled row, or the icon alone when the sidebar is a rail.
      return h(React.Fragment, null,
        h(Styles),
        h('div', { className: wide ? 'arena-dock-entry arena-dock-wide' : 'arena-dock-entry' },
          h('button', {
            type: 'button',
            className: 'arena-dock-button',
            onClick: onToggle,
            title: label,
            'aria-label': label,
            'aria-pressed': open,
          },
          h('span', { className: 'arena-dock-glyph' }, h(ArenaGlyph, { size: 16 })),
          wide ? h('span', { className: 'arena-dock-label' }, t('title')) : null)))
    }

    /**
     * The plugin page's own configuration block.
     *
     * Registered on `plugins.bundle.config` so it renders on this bundle's page.
     * Mirrors the reference plugin's approach: a radiogroup of plain buttons
     * rather than a host component, so it needs no extra package at runtime.
     */
    /**
     * Prompt configuration, rendered inside the plugin page.
     *
     * Reads and writes through the Host, because the prompt is composed there.
     * The protected footer is shown read-only: it is appended at send time and
     * cannot be removed, so a custom template can never stall a match.
     */
    function ArenaPromptSettings({ t }) {
      const [draft, setDraft] = useState(null)
      const [remote, setRemote] = useState(null)
      const [status, setStatus] = useState(null)
      const [preview, setPreview] = useState(null)
      const [busy, setBusy] = useState(false)
      const personaRef = useRef(null)
      const turnRef = useRef(null)

      const adopt = useCallback((payload) => {
        setRemote(payload)
        setDraft({
          preset: payload.prompts.preset,
          lang: payload.prompts.lang,
          persona: payload.prompts.persona,
          turn: payload.prompts.turn,
        })
      }, [])

      useEffect(() => {
        let alive = true
        void api(ROUTES.prompts, {}, t).then((payload) => {
          if (alive) adopt(payload)
        }).catch((error) => {
          if (alive) setStatus({ kind: 'error', text: errorTextOf(error, t) })
        })
        return () => { alive = false }
      }, [adopt, t])

      const edit = (field, value) => {
        setPreview(null)
        setDraft((current) => (current === null ? current : { ...current, [field]: value, preset: 'custom' }))
      }

      /** Insert a placeholder where the caret is, or append it. */
      const insert = (token, ref) => {
        const node = ref.current
        const field = ref === personaRef ? 'persona' : 'turn'
        setDraft((current) => {
          if (current === null) return current
          const text = current[field]
          const at = node === null || node === undefined ? text.length : node.selectionStart ?? text.length
          const next = `${text.slice(0, at)}${token}${text.slice(at)}`
          return { ...current, [field]: next, preset: 'custom' }
        })
        setPreview(null)
      }

      const usePreset = (preset) => {
        const builtin = remote?.builtins?.[preset]
        if (builtin === undefined) return
        setPreview(null)
        setDraft({ preset, footerLang: preset, persona: builtin.persona, turn: builtin.turn })
        setStatus(null)
      }

      const save = async () => {
        if (draft === null) return
        setBusy(true)
        setStatus(null)
        try {
          const payload = await api(ROUTES.prompts, { method: 'POST', body: draft }, t)
          adopt(payload)
          setStatus({ kind: 'ok', text: t('promptSaved') })
        } catch (error) {
          setStatus({ kind: 'error', text: errorTextOf(error, t) })
        } finally {
          setBusy(false)
        }
      }

      const restore = async () => {
        setBusy(true)
        setStatus(null)
        try {
          const payload = await api(ROUTES.promptsReset, { method: 'POST', body: { preset: 'zh' } }, t)
          adopt(payload)
          setStatus({ kind: 'ok', text: t('promptReset') })
        } catch (error) {
          setStatus({ kind: 'error', text: errorTextOf(error, t) })
        } finally {
          setBusy(false)
        }
      }

      const showPreview = async () => {
        if (draft === null) return
        setBusy(true)
        setStatus(null)
        try {
          setPreview(await api(ROUTES.promptsPreview, { method: 'POST', body: draft }, t))
        } catch (error) {
          setStatus({ kind: 'error', text: errorTextOf(error, t) })
        } finally {
          setBusy(false)
        }
      }

      if (draft === null || remote === null) {
        return h(React.Fragment, null, h(Styles),
          h('div', { className: 'arena-setting arena-setting-stack' },
            h('div', { className: 'arena-setting-copy' },
              h('strong', null, t('promptTitle')),
              h('p', null, status?.kind === 'error' ? status.text : t('loading')))))
      }

      const presetChoices = [
        { value: 'zh', label: t('promptPresetZh') },
        { value: 'en', label: t('promptPresetEn') },
        { value: 'custom', label: t('promptPresetCustom') },
      ]
      const footerLangChoices = [
        { value: 'zh', label: t('promptFooterZh') },
        { value: 'en', label: t('promptFooterEn') },
      ]
      const missingTurn = remote.inspection?.turn?.missing ?? []

      return h(React.Fragment, null,
        h(Styles),
        h('div', { className: 'arena-setting arena-setting-stack' },
          h('div', { className: 'arena-setting-head' },
            h('div', { className: 'arena-setting-copy' },
              h('strong', null, t('promptTitle')),
              h('p', null, t('promptHint'))),
            h('div', { className: 'arena-setting-choices', role: 'radiogroup', 'aria-label': t('promptTitle') },
              presetChoices.map((choice) => h('button', {
                key: choice.value,
                type: 'button',
                role: 'radio',
                'aria-checked': draft.preset === choice.value,
                disabled: choice.value === 'custom',
                className: draft.preset === choice.value
                  ? 'arena-setting-choice isSelected'
                  : 'arena-setting-choice',
                onClick: () => { if (choice.value !== 'custom') usePreset(choice.value) },
              }, choice.label)))),

          h('label', { className: 'arena-setting-field' },
            h('span', { className: 'arena-setting-label' },
              t('promptPersona'),
              h('em', null, t('promptPersonaNote'))),
            h('textarea', {
              ref: personaRef,
              className: 'arena-setting-textarea',
              rows: 6,
              spellCheck: false,
              value: draft.persona,
              onChange: (event) => edit('persona', event.target.value),
            })),

          h('label', { className: 'arena-setting-field' },
            h('span', { className: 'arena-setting-label' },
              t('promptTurn'),
              h('em', null, t('promptTurnNote'))),
            h('textarea', {
              ref: turnRef,
              className: 'arena-setting-textarea',
              rows: 10,
              spellCheck: false,
              value: draft.turn,
              onChange: (event) => edit('turn', event.target.value),
            })),

          h('div', { className: 'arena-setting-field' },
            h('span', { className: 'arena-setting-label' }, t('promptPlaceholders')),
            h('div', { className: 'arena-setting-tokens' },
              (remote.placeholders ?? []).map((entry) => h('button', {
                key: entry.token,
                type: 'button',
                className: 'arena-setting-token',
                title: entry.zh,
                onClick: () => insert(entry.token, turnRef),
              }, entry.token)))),

          missingTurn.length === 0 ? null : h('p', { className: 'arena-setting-warn' },
            `${t('promptMissingHint')} ${missingTurn.join(' ')}`),

          h('div', { className: 'arena-setting-field' },
            h('div', { className: 'arena-setting-head' },
              h('span', { className: 'arena-setting-label' }, t('promptFooter')),
              h('div', { className: 'arena-setting-choices', role: 'radiogroup', 'aria-label': t('promptFooter') },
                footerLangChoices.map((choice) => h('button', {
                  key: choice.value,
                  type: 'button',
                  role: 'radio',
                  'aria-checked': draft.lang === choice.value,
                  className: draft.lang === choice.value
                    ? 'arena-setting-choice isSelected'
                    : 'arena-setting-choice',
                  onClick: () => setDraft((current) => ({ ...current, lang: choice.value })),
                }, choice.label)))),
            h('pre', { className: 'arena-setting-readonly' }, remote.footer?.[draft.lang] ?? '')),

          preview === null ? null : h('div', { className: 'arena-setting-field' },
            h('span', { className: 'arena-setting-label' }, t('promptPreviewTitle')),
            h('pre', { className: 'arena-setting-readonly arena-setting-preview' }, preview.turn)),

          status === null ? null : h('p', {
            className: status.kind === 'error' ? 'arena-setting-warn' : 'arena-setting-ok',
          }, status.text),

          h('div', { className: 'arena-setting-actions' },
            h('button', {
              type: 'button',
              className: 'arena-setting-btn',
              disabled: busy,
              onClick: () => void showPreview(),
            }, t('promptPreview')),
            h('span', { className: 'arena-grow' }),
            h('button', {
              type: 'button',
              className: 'arena-setting-btn',
              disabled: busy,
              onClick: () => void restore(),
            }, t('promptRestore')),
            h('button', {
              type: 'button',
              className: 'arena-setting-btn arena-setting-primary',
              disabled: busy,
              onClick: () => void save(),
            }, t('promptSave')))))
    }

    /**
     * Localized names for the presets this deployment ships.
     *
     * The preset declarations carry ids only, so the roster reports `standard`,
     * `minimal`, … as the display name. A preset we do not know keeps whatever the
     * host published, and one with no name at all still shows its id.
     */
    const PRESET_LABELS = {
      standard: 'presetNameStandard',
      // DSH ships this one without a name of its own, so the roster can only offer
      // the id. Listed here because it is a built-in; a preset this plugin has never
      // seen still falls back to its own name, then to a readable id.
      chat: 'presetNameChat',
      minimal: 'presetNameMinimal',
      ptc: 'presetNamePtc',
      cordis: 'presetNameCordis',
    }

    /**
     * Turn an id into something readable.
     *
     * A preset with no name still has to be shown, and its raw id ("my-preset") reads
     * like a mistake. This only formats; it invents no meaning.
     */
    function readablePresetId(id) {
      const words = String(id ?? '').split(/[-_.\s]+/).filter(Boolean)
      if (words.length === 0) return String(id ?? '')
      return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')
    }

    /**
     * The label for one preset, with no per-preset code required.
     *
     * Precedence: the roster's own name when it says more than the id; then this
     * plugin's Chinese for a built-in it shipped against; then a readable form of the
     * id. A preset added later -- by the deployment or by the user -- always gets a
     * label here. It gets a Chinese one only if the roster supplies it: the plugin
     * cannot translate an id it has never seen, and requiring a new entry every time a
     * preset appears is exactly what this avoids.
     */
    function presetLabel(preset, t) {
      const name = typeof preset?.name === 'string' ? preset.name.trim() : ''
      if (name !== '' && name !== preset?.id) return name
      const key = PRESET_LABELS[preset?.id]
      if (key !== undefined) return t(key)
      return readablePresetId(preset?.id)
    }

    /**
     * Arena-wide agent preset chooser.
     *
     * The roster comes from the deployment, so the list always reflects what is
     * actually installable. A preset that failed to activate is shown disabled:
     * choosing it there would kill a match at creation.
     */
    function ArenaPresetPicker({ t }) {
      const [state, setState] = useState(null)
      const [status, setStatus] = useState(null)
      const [busy, setBusy] = useState(false)

      useEffect(() => {
        let alive = true
        void api(ROUTES.agentPreset, {}, t).then((payload) => {
          if (alive) setState(payload)
        }).catch((error) => {
          if (alive) setStatus({ kind: 'error', text: errorTextOf(error, t) })
        })
        return () => { alive = false }
      }, [t])

      const choose = async (agentPreset) => {
        setBusy(true)
        setStatus(null)
        try {
          setState(await api(ROUTES.agentPreset, { method: 'POST', body: { agentPreset } }, t))
          setStatus(null)
        } catch (error) {
          setStatus({ kind: 'error', text: errorTextOf(error, t) })
        } finally {
          setBusy(false)
        }
      }

      if (state === null) {
        return h(React.Fragment, null, h(Styles),
          h('div', { className: 'arena-setting-panel' },
            h('div', { className: 'arena-setting-copy' },
              h('strong', null, t('presetTitle')),
              h('p', null, status?.kind === 'error' ? status.text : t('loading')))))
      }

      const presets = state.presets ?? []
      const choices = [
        { id: null, label: t('presetFollow'), hint: null, disabled: false },
        ...presets.map((preset) => ({
          id: preset.id,
          label: presetLabel(preset, t),
          hint: preset.description,
          disabled: preset.broken !== null,
        })),
      ]

      return h(React.Fragment, null,
        h(Styles),
        h('div', { className: 'arena-setting-panel' },
          h('div', { className: 'arena-setting-copy' },
            h('strong', null, t('presetTitle')),
            h('p', null, t('presetHint'))),
          presets.length === 0
            ? h('p', { className: 'arena-setting-warn' },
              (state.failures ?? []).length > 0
                // A failed roster read is not "no presets": say which so it can be fixed.
                ? `${t('presetReadFailed')} ${state.failures.map((failure) => failure.message).join('; ')}`
                : t('presetEmpty'))
            : h('div', { className: 'arena-setting-controls' },
              h('div', { className: 'arena-setting-choices', role: 'radiogroup', 'aria-label': t('presetTitle') },
                choices.map((choice) => h('button', {
                  key: choice.id ?? 'follow',
                  type: 'button',
                  role: 'radio',
                  'aria-checked': (state.selected ?? null) === choice.id,
                  disabled: busy || choice.disabled,
                  title: choice.hint === null ? undefined : choice.hint,
                  className: (state.selected ?? null) === choice.id
                    ? 'arena-setting-choice isSelected'
                    : 'arena-setting-choice',
                  onClick: () => { void choose(choice.id) },
                }, choice.disabled ? `${choice.label} · ${t('presetBroken')}` : choice.label)))),
          // Only a failure is shown: the description already says the choice applies to
          // new matches, so a confirmation would add nothing.
          status?.kind === 'error' ? h('p', { className: 'arena-setting-warn' }, status.text) : null))
    }

    /**
     * Sound preferences for this window.
     *
     * Kept in local storage rather than the arena store: whether a window makes
     * noise is a property of the window, not of the matches it is showing.
     */
    function ArenaSoundSettings({ t }) {
      const [prefs, setPrefs] = useState(() => readSoundPrefs())

      const update = (next) => {
        setPrefs(next)
        writeSoundPrefs(next)
      }

      return h('div', { className: 'arena-setting' },
        h('div', { className: 'arena-setting-copy' },
          h('strong', null, t('soundTitle')),
          h('p', null, t('soundHint'))),
        h('div', { className: 'arena-sound-controls' },
          // On or off is a switch, the way the host draws every other boolean on its
          // settings pages: the state is the position of the knob, not a word that has
          // to be read against a border.
          h('button', {
            type: 'button',
            role: 'switch',
            'aria-checked': prefs.enabled,
            'aria-label': t('soundToggle'),
            title: t('soundToggle'),
            className: prefs.enabled ? 'arena-switch isOn' : 'arena-switch',
            onClick: () => update({ ...prefs, enabled: !prefs.enabled }),
          }, h('span', { className: 'arena-switch-knob' })),
          h('label', { className: 'arena-sound-volume' },
            h('span', null, t('soundVolume')),
            h('input', {
              type: 'range',
              min: 0,
              max: 100,
              step: 5,
              value: Math.round(prefs.volume * 100),
              disabled: !prefs.enabled,
              onChange: (event) => update({ ...prefs, volume: Number(event.target.value) / 100 }),
            }),
            h('span', { className: 'arena-sound-value' }, `${Math.round(prefs.volume * 100)}%`)),
          h('button', {
            type: 'button',
            className: 'arena-setting-choice',
            onClick: () => moveSounds.play('check'),
          }, t('soundTest'))))
    }

    /**
     * How long a seat may think, and what happens when it stops thinking.
     *
     * The timeout is a policy, not a constant: an unattended model that stalls should
     * not decide a match by itself, and some users would rather wait forever than see a
     * game awarded on a clock. Zero is therefore a real option, not an error.
     */
    function ArenaTimeoutSettings({ t }) {
      const [state, setState] = useState({ phase: 'loading' })
      const [draft, setDraft] = useState({ minutes: '10', action: 'wait', retries: '2' })

      useEffect(() => {
        let live = true
        api(ROUTES.timeout, {}, t)
          .then((payload) => {
            if (!live) return
            setDraft({
              minutes: String(Math.round((payload?.timeoutMs ?? 0) / 60000)),
              action: payload?.action ?? 'wait',
              retries: String(payload?.retryCount ?? 2),
            })
            setState({ phase: 'ready', limits: payload })
          })
          .catch(() => { if (live) setState({ phase: 'ready', limits: null }) })
        return () => { live = false }
      }, [t])

      const save = async (next) => {
        setDraft(next)
        const minutes = Number(next.minutes)
        try {
          const payload = await api(ROUTES.timeout, {
            method: 'POST',
            body: {
              // 0 is "no limit"; anything unparsable keeps the previous value by being
              // sent as the number the input already shows.
              timeoutMs: Number.isFinite(minutes) ? Math.max(0, minutes) * 60000 : undefined,
              action: next.action,
              retryCount: Number(next.retries),
            },
          }, t)
          setState((current) => ({ ...current, limits: { ...current.limits, ...payload } }))
        } catch (error) {
          setState({ phase: 'error', message: error instanceof Error ? error.message : String(error) })
        }
      }

      const actions = [
        { value: 'wait', label: t('timeoutWait'), hint: t('timeoutWaitHint') },
        { value: 'forfeit', label: t('timeoutForfeit'), hint: t('timeoutForfeitHint') },
        { value: 'retry', label: t('timeoutRetry'), hint: t('timeoutRetryHint') },
      ]
      const maxMinutes = Math.round((state.limits?.maxTimeoutMs ?? 14400000) / 60000)

      return h('div', { className: 'arena-setting-panel' },
        h('div', { className: 'arena-setting-copy' },
          h('strong', null, t('timeoutTitle')),
          h('p', null, t('timeoutHint'))),
        h('div', { className: 'arena-setting-controls' },
          h('label', { className: 'arena-timeout-field' },
            h('span', null, t('timeoutMinutes')),
            h('input', {
              type: 'number',
              min: 0,
              max: maxMinutes,
              step: 1,
              className: 'arena-setting-input arena-timeout-number',
              value: draft.minutes,
              disabled: state.phase === 'loading',
              onChange: (event) => {
                // Save on blur rather than on each keystroke: typing "10" would
                // otherwise store "1" first and restart the clock under a live turn.
                setDraft((current) => ({ ...current, minutes: event.target.value }))
              },
              onBlur: () => { void save(draft) },
            })),
          h('label', { className: 'arena-timeout-field' },
            h('span', null, t('timeoutRetries')),
            h('input', {
              type: 'number',
              min: 0,
              max: state.limits?.maxRetryCount ?? 10,
              step: 1,
              className: 'arena-setting-input arena-timeout-number',
              value: draft.retries,
              // Present but inert unless retrying: hiding it would resize the row every
              // time the action changed.
              disabled: draft.action !== 'retry',
              onChange: (event) => setDraft((current) => ({ ...current, retries: event.target.value })),
              onBlur: () => { void save(draft) },
            }))),
        h('div', { className: 'arena-setting-controls' },
          h('div', { className: 'arena-setting-choices', role: 'radiogroup', 'aria-label': t('timeoutAction') },
            actions.map((entry) => h('button', {
              key: entry.value,
              type: 'button',
              role: 'radio',
              // The explanation travels with the button. A line of copy under the
              // control changed the row's height whenever the choice changed, which is
              // the same reflow this page was just fixed for.
              title: entry.hint,
              'aria-checked': draft.action === entry.value,
              className: draft.action === entry.value
                ? 'arena-setting-choice isSelected'
                : 'arena-setting-choice',
              onClick: () => { void save({ ...draft, action: entry.value }) },
            }, entry.label)))))
    }

    /**
     * What happens to a seat's conversation when its match ends.
     *
     * Kept in the Host's settings document rather than the window, so the choice
     * follows the profile rather than one browser. "Keep" is the default because a
     * seat is the user's own conversation: nothing may leave their sidebar unasked.
     */
    function ArenaRetirementSettings({ t }) {
      const [selected, setSelected] = useState(null)
      const [status, setStatus] = useState(null)

      useEffect(() => {
        let live = true
        api(ROUTES.retirement, {}, t)
          .then((payload) => {
            if (live) setSelected(payload?.selected === 'archive' ? 'archive' : 'keep')
          })
          .catch(() => {
            if (live) setSelected('keep')
          })
        return () => { live = false }
      }, [t])

      const choose = async (value) => {
        setSelected(value)
        try {
          await api(ROUTES.retirement, { method: 'POST', body: { retirement: value } }, t)
          // No confirmation on success: the description already says the change is
          // saved at once. A failed write still has to be visible.
          setStatus(null)
        } catch (error) {
          setStatus(error instanceof Error ? error.message : String(error))
        }
      }

      const choices = [
        { value: 'keep', label: t('retirementKeep') },
        { value: 'archive', label: t('retirementArchive') },
      ]

      return h('div', { className: 'arena-setting-panel' },
        h('div', { className: 'arena-setting-copy' },
          h('strong', null, t('retirementTitle')),
          h('p', null, t('retirementHint'))),
        h('div', { className: 'arena-setting-controls' },
          h('div', { className: 'arena-setting-choices', role: 'radiogroup', 'aria-label': t('retirementTitle') },
          choices.map((choice) => h('button', {
            key: choice.value,
            type: 'button',
            role: 'radio',
            'aria-checked': selected === choice.value,
            disabled: selected === null,
            className: selected === choice.value ? 'arena-setting-choice isSelected' : 'arena-setting-choice',
            onClick: () => { void choose(choice.value) },
          }, choice.label)))))
    }

    function ArenaPluginOptions({ t }) {
      const [, forceRender] = useState(0)
      useEffect(() => ARENA_STORE.subscribe(() => forceRender((value) => value + 1)), [])
      const current = ARENA_STORE.getEntryStyle()
      const choices = [
        { value: ENTRY_STYLE.standard, label: t('entryStandard') },
        { value: ENTRY_STYLE.compact, label: t('entryCompact') },
      ]
      return h(React.Fragment, null,
        h(Styles),
        h('div', { className: 'arena-setting' },
          h('div', { className: 'arena-setting-copy' },
            h('strong', null, t('entryStyleTitle')),
            h('p', null, t('entryStyleHint'))),
          h('div', {
            className: 'arena-setting-choices',
            role: 'radiogroup',
            'aria-label': t('entryStyleTitle'),
          },
          choices.map((choice) => h('button', {
            key: choice.value,
            type: 'button',
            role: 'radio',
            'aria-checked': current === choice.value,
            className: current === choice.value ? 'arena-setting-choice isSelected' : 'arena-setting-choice',
            onClick: () => ARENA_STORE.setEntryStyle(choice.value),
          }, choice.label)))),
        h(ArenaTimeoutSettings, { t }),
        h(ArenaRetirementSettings, { t }),
        h(ArenaSoundSettings, { t }),
        h(ArenaPresetPicker, { t }),
        h(ArenaPromptSettings, { t }))
    }

    return {
      inject: ['slots', 'locale', 'uiWorkspace'],
      apply(ctx) {
        ctx.effect(
          () => ctx.locale.register(NS, { en: DICT.en, zh: DICT.zh }),
          'dsh-agent-arena: dictionaries',
        )

        /** Open a player's own session as a normal conversation. */
        /**
         * Open one seat's conversation.
         *
         * A seat is archived when its match ends, so opening it has to bring it back
         * first -- otherwise the click leads to a conversation the sidebar no longer
         * shows and the user cannot find it again. Unarchiving an active seat is a
         * no-op, so this runs for every seat rather than only retired ones.
         */
        const onOpenSession = (sessionId) => {
          let opened = false
          const open = () => {
            if (opened) return
            opened = true
            try {
              ctx.uiWorkspace.openSession(sessionId)
            } catch (failure) {
              console.warn('[dsh-agent-arena] could not open the player session', failure)
            }
          }
          // A slow Host must not make the click feel dead; the conversation is
          // readable either way, so open after a short wait regardless.
          const timer = window.setTimeout(open, 1200)
          api(ROUTES.reopen, { method: 'POST', body: { sessionId } })
            .catch(() => {})
            .then(() => {
              window.clearTimeout(timer)
              open()
            })
        }

        // The one fixed place the arena is opened from, beside the sidebar's foot
        // actions. A sidebar entry here never drifts, cannot be dragged out of
        // reach, and replaces the floating launcher that was easy to lose.
        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'dsh-agent-arena',
          order: 20,
          locale: NS,
        }, ArenaDockButton))

        // This bundle's own configuration, rendered on its page in the plugin
        // manager. The key is the package name.
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: 'dsh-agent-arena',
          locale: NS,
        }, ArenaPluginOptions))

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'dsh-agent-arena',
          order: 40,
          locale: NS,
        }, ({ t }) => h(ArenaWindow, { onOpenSession, t })))
      },
    }
  },
})
