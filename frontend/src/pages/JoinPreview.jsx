import React, { useState, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import AmbientBg from '../components/layout/AmbientBg'
import { useLang } from '../hooks/useLang'
import { useLocalStorage } from '../hooks/useLocalStorage'
import { useToast } from '../components/ui/Toast'
import { useSocket } from '../hooks/useSocket'
import { joinRoom } from '../services/socket'
import { SOCKET_EVENTS as E, C, AVATARS } from '../utils/constants'

// Минималистичный пикер аватаров
function AvatarRow({ idx, onChange }) {
  const av = AVATARS[idx % AVATARS.length]
  return (
    <div className="flex flex-col items-center gap-2">
      {/* Большой аватар с glow */}
      <div className="flex items-center gap-4">
        <button
          onClick={() => onChange((idx - 1 + AVATARS.length) % AVATARS.length)}
          className="w-10 h-10 rounded-2xl flex items-center justify-center font-black text-xl transition-all hover:scale-110 active:scale-90"
          style={{ background: 'rgba(255,255,255,0.08)', color: 'rgba(255,255,255,0.7)' }}>
          ‹
        </button>

        <div className="relative cursor-pointer" onClick={() => onChange((idx + 1) % AVATARS.length)}>
          <div className="absolute inset-0 rounded-full"
            style={{ background: `radial-gradient(circle,${av.color}55 0%,transparent 70%)`, transform: 'scale(1.5)', filter: 'blur(18px)' }} />
          <div className="relative w-28 h-28 rounded-full flex items-center justify-center"
            style={{
              background: `radial-gradient(circle at 35% 30%,${av.color}ff,${av.color}99)`,
              border: `4px solid ${av.color}77`,
              boxShadow: `0 12px 40px ${av.color}66, 0 0 0 10px ${av.color}12`,
            }}>
            <span className="text-6xl select-none" style={{ filter: 'drop-shadow(0 4px 8px rgba(0,0,0,0.6))' }}>
              {av.emoji}
            </span>
            <div className="absolute top-[13%] left-[20%] w-[32%] h-[18%] rounded-full bg-white/30 blur-sm pointer-events-none"
              style={{ transform: 'rotate(-25deg)' }} />
          </div>
        </div>

        <button
          onClick={() => onChange((idx + 1) % AVATARS.length)}
          className="w-10 h-10 rounded-2xl flex items-center justify-center font-black text-xl transition-all hover:scale-110 active:scale-90"
          style={{ background: 'rgba(255,255,255,0.08)', color: 'rgba(255,255,255,0.7)' }}>
          ›
        </button>
      </div>
      <p className="font-display font-black text-xs tracking-widest" style={{ color: C.dim }}>
        нажми для смены
      </p>

      {/* Мини-полоска всех аватаров */}
      <div className="flex gap-1.5 mt-1 flex-wrap justify-center max-w-[260px]">
        {AVATARS.map((a, i) => (
          <button key={i} onClick={() => onChange(i)}
            className="transition-all duration-200"
            style={{
              width: i === idx ? 36 : 28,
              height: i === idx ? 36 : 28,
              borderRadius: '50%',
              background: `radial-gradient(circle at 35% 30%,${a.color}ff,${a.color}99)`,
              border: i === idx ? `2px solid ${a.color}` : '2px solid transparent',
              boxShadow: i === idx ? `0 0 12px ${a.color}88` : 'none',
              transform: i === idx ? 'scale(1)' : 'scale(0.85)',
              fontSize: i === idx ? 16 : 13,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
            {a.emoji}
          </button>
        ))}
      </div>
    </div>
  )
}

// Фейковые "карточки" комнаты под блюром
function BlurredLobbyBg({ code, playerCount = 3 }) {
  const fakeNames = ['Alex', 'Maria', 'John', '...']
  const fakeAvs   = [AVATARS[0], AVATARS[2], AVATARS[4], AVATARS[7]]
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-6 p-8 pointer-events-none select-none">
      {/* Room code */}
      <div className="flex gap-2">
        {code.split('').map((ch, i) => (
          <div key={i} className="w-12 h-14 rounded-2xl flex items-center justify-center font-mono font-black text-2xl"
            style={{ background: 'rgba(253,224,71,0.08)', color: `${C.yellowL}66`, boxShadow: `0 0 12px rgba(253,224,71,0.15)` }}>
            {ch}
          </div>
        ))}
      </div>

      {/* Player grid */}
      <div className="flex gap-4">
        {fakeAvs.slice(0, playerCount).map((av, i) => (
          <div key={i} className="flex flex-col items-center gap-2">
            <div className="w-14 h-14 rounded-full flex items-center justify-center text-3xl"
              style={{ background: `radial-gradient(circle at 35% 30%,${av.color}88,${av.color}44)`, border: `2px solid ${av.color}44` }}>
              {av.emoji}
            </div>
            <span className="font-display font-black text-xs" style={{ color: 'rgba(255,255,255,0.3)' }}>
              {fakeNames[i]}
            </span>
          </div>
        ))}
      </div>

      {/* Fake button */}
      <div className="w-48 h-12 rounded-2xl font-display font-black text-sm flex items-center justify-center"
        style={{ background: 'rgba(74,222,128,0.12)', color: 'rgba(74,222,128,0.3)' }}>
        ▶ НАЧАТЬ ИГРУ
      </div>
    </div>
  )
}

export default function JoinPreview() {
  const { code }   = useParams()
  const navigate   = useNavigate()
  const toast      = useToast()
  const { t }      = useLang()

  const [savedNick,  setSavedNick]  = useLocalStorage('ff_nickname', '')
  const [savedAvIdx, setSavedAvIdx] = useLocalStorage('ff_avatar', 0)
  const [nickname,   setNickname]   = useState(savedNick)
  const [avatarIdx,  setAvatarIdx]  = useState(savedAvIdx)
  const [loading,    setLoading]    = useState(false)
  const [roomInfo,   setRoomInfo]   = useState(null) // { creator, playerCount, status }

  // Fetch basic room info without joining
  useEffect(() => {
    fetch(`/api/room/${code}/preview`)
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (d) setRoomInfo(d) })
      .catch(() => {})
  }, [code])

  useSocket({
    [E.JOINED_ROOM]: (room) => {
      setLoading(false)
      // Save to localStorage
      setSavedNick(nickname)
      setSavedAvIdx(avatarIdx)
      localStorage.setItem(`ff_creator_${code}`, room.creator)
      const active = room.status === 'writing' || room.status === 'voting'
      navigate(active ? `/game/${code}` : `/lobby/${code}`)
    },
    [E.GAME_ERROR]: ({ message }) => { setLoading(false); toast(message, 'error') },
  })

  function handleJoin() {
    if (!nickname.trim()) { toast(t('errNick'), 'error'); return }
    setLoading(true)
    joinRoom({ roomCode: code, nickname: nickname.trim(), avatarIdx })
  }

  const playerCount = roomInfo?.playerCount ?? 3

  return (
    <div className="min-h-screen relative overflow-hidden flex items-center justify-center"
      style={{ background: '#0d0520' }}>
      <AmbientBg />

      {/* Blurred lobby behind everything */}
      <div className="absolute inset-0 z-0" style={{ filter: 'blur(12px)', opacity: 0.35 }}>
        <BlurredLobbyBg code={code} playerCount={playerCount} />
      </div>

      {/* Darkening vignette */}
      <div className="absolute inset-0 z-[1]"
        style={{ background: 'radial-gradient(ellipse 100% 100% at 50% 50%, rgba(13,5,32,0.55) 0%, rgba(13,5,32,0.85) 100%)' }} />

      {/* ── Modal card ── */}
      <div className="relative z-10 w-full max-w-sm mx-4 animate-scale-in"
        style={{
          background: 'rgba(20,8,55,0.75)',
          backdropFilter: 'blur(32px) saturate(180%)',
          borderRadius: 28,
          boxShadow: '0 2px 0 rgba(255,255,255,0.08) inset, 0 0 60px rgba(124,58,237,0.3), 0 30px 80px rgba(0,0,0,0.7)',
        }}>

        {/* Top accent gradient bar */}
        <div className="h-1 rounded-t-[28px]"
          style={{ background: `linear-gradient(90deg,${C.purple},${C.pink},${C.yellowL})` }} />

        <div className="px-6 pt-6 pb-7 flex flex-col gap-6">

          {/* Header */}
          <div className="text-center">
            <div className="flex items-center justify-center gap-1 mb-1">
              <span className="font-display font-black text-lg text-shadow">FACTOR</span>
              <span className="font-display font-black text-lg text-gradient-gold text-shadow">FICTION</span>
              <span className="text-base ml-0.5">🎭</span>
            </div>
            <p className="font-display font-black text-xs tracking-widest uppercase" style={{ color: C.dim }}>
              Тебя пригласили в комнату
            </p>
            {/* Room code mini-badge */}
            <div className="flex justify-center gap-1.5 mt-3">
              {code.split('').map((ch, i) => (
                <span key={i} className="w-9 h-10 rounded-xl flex items-center justify-center font-mono font-black text-lg"
                  style={{ background: 'rgba(253,224,71,0.12)', color: C.yellowL, boxShadow: `0 0 10px rgba(253,224,71,0.2)` }}>
                  {ch}
                </span>
              ))}
            </div>
            {roomInfo && (
              <p className="font-display text-xs mt-2" style={{ color: C.dim }}>
                Создатель: <span style={{ color: C.muted }}>{roomInfo.creator}</span>
                {' · '}
                <span style={{ color: C.greenL }}>{roomInfo.playerCount}</span> игрок{roomInfo.playerCount === 1 ? '' : roomInfo.playerCount < 5 ? 'а' : 'ов'}
              </p>
            )}
          </div>

          {/* Divider */}
          <div style={{ height: 1, background: 'rgba(255,255,255,0.07)' }} />

          {/* Avatar picker */}
          <AvatarRow idx={avatarIdx} onChange={v => { setAvatarIdx(v); setSavedAvIdx(v) }} />

          {/* Nickname */}
          <div className="flex flex-col gap-2">
            <label className="font-display font-black text-xs tracking-widest uppercase text-center"
              style={{ color: C.dim }}>
              {t('nickname')}
            </label>
            <input
              className="inp text-lg text-center"
              placeholder={t('enterNick')}
              value={nickname}
              maxLength={20}
              autoFocus
              onChange={e => { setNickname(e.target.value); setSavedNick(e.target.value) }}
              onKeyDown={e => e.key === 'Enter' && handleJoin()}
            />
          </div>

          {/* Join button */}
          <button onClick={handleJoin} disabled={loading || !nickname.trim()}
            className="btn-green w-full py-4 text-xl rounded-2xl">
            {loading
              ? <span className="w-5 h-5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
              : '→ Войти в комнату'}
          </button>

          {/* Back link */}
          <button onClick={() => navigate('/')}
            className="font-display font-black text-xs text-center transition-colors hover:text-white"
            style={{ color: C.dim }}>
            ← На главную
          </button>
        </div>
      </div>
    </div>
  )
}
