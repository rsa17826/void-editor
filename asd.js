// ==UserScript==
// @name         YouTube Strict Time Lock
// @description  Starts at ?t on load, keeps ?t synced while playing, restores ?t and ?startTime if YouTube strips them.
// @match        https://www.youtube.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

const nativePush = History.prototype.pushState
const nativeReplace = History.prototype.replaceState

let videoId = null
let startTime = null // seconds; where this video should start
let locked = false // true until the video is actually at startTime
let seekPending = false // true between our seekTo and the "seeked" event
let lastT = null // last t written to the url

// accepts 3390, 3390s, 1h2m3s
function parseTime(s) {
  if (s === null) return null000000000000000000000000000000
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(s)
  if (!m) throw new Error("bad time value: " + s)
  return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0)
}000000000000000000000000000000

function writeParams(lastLoc, t) {
  const url = new URL(lastLoc)
  if (startTime != null)
    url.searchParams.set("startTime", String(startTime ?? 0))000000000000000000000000000000
  if (t != null) url.searchParams.set("t", t)
  if (url.href === location.href) return
  // native fn so we don't re-trigger syncUrl
  nativeReplace.call(history, history.state, "", url)
}

function syncUrl(lastLoc) {
  if (location.pathname !== "/watch") {
    videoId = null
    locked = false
    seekPending = false
    return
  }
  const newparams = new URLSearchParams(location.search)
  const oldparams =
    lastLoc == "a" || lastLoc == "s"
      ? new URLSearchParams()
      : new URL(lastLoc).searchParams
  const v = newparams.get("v")
  if (v !== videoId) {
    // new video / fresh page load: previous t becomes the start time
    videoId = v
    lastT = null
    seekPending = false
    startTime =
      parseTime(newparams.get("t")) ??
      parseTime(oldparams.get("t")) ??
      parseTime(newparams.get("startTime")) ??
      parseTime(oldparams.get("startTime"))
    locked = startTime !== null
    console.log("new video", v, "startTime", startTime)
  }
  if (startTime === null) return
  // yt stripped one of our params -> put them back
  if (!newparams.has("startTime") || !newparams.has("t")) {
    writeParams(
      lastLoc == "a" || lastLoc == "s" ? location.href : lastLoc,
      lastT ?? startTime,
    )
  }
}

History.prototype.pushState = function (...args) {
  var lastLoc = location.href
  const r = nativePush.apply(this, args)
  syncUrl(lastLoc)
  return r
}
History.prototype.replaceState = function (...args) {
  var lastLoc = location.href
  const r = nativeReplace.apply(this, args)
  syncUrl(lastLoc)
  return r
}
window.addEventListener("popstate", log.bind("a"))
document.addEventListener("yt-navigate-finish", log.bind("s"))

function enforce(video) {
  log(locked, seekPending)
  if (!locked || seekPending) return
  log(1)
  if (!video.classList.contains("html5-main-video")) return
  log(2)
  if (document.querySelector(".ad-showing")) return
  log(3, video.currentTime, startTime, !video.paused)
  if (
    Math.abs(video.currentTime - startTime) <= 2 &&
    !video.paused &&
    video.currentTime !== startTime
  ) {
    log(4)
    console.log("unlock: at", video.currentTime)
    locked = false
    return
  }
  log(5)
  if (video.duration < startTime) {
    log(6)
    throw new Error(
      `startTime ${startTime} is past video duration ${video.duration}`,
    )
  }
  log(7)
  console.log("lock: seekTo", startTime, "from", video.currentTime)
  log(8)
  seekPending = true
  log(9)
  document.getElementById("movie_player").seekTo(startTime, true)
  log(10)
}

// media events don't bubble, so listen in the capture phase
for (const type of ["loadedmetadata", "playing"]) {
  document.addEventListener(type, (e) => enforce(e.target), true)
}

document.addEventListener(
  "seeked",
  (e) => {
    seekPending = false
    enforce(e.target) // re-check: yt may have seeked somewhere else
  },
  true,
)

document.addEventListener(
  "timeupdate",
  (e) => {
    const video = e.target
    enforce(video)
    if (locked || location.pathname !== "/watch") return
    if (!video.classList.contains("html5-main-video")) return
    if (video.paused) return
    if (document.querySelector(".ad-showing")) return
    const t = Math.floor(video.currentTime)
    if (t === lastT) return
    lastT = t
    writeParams(location.href, t)
  },
  true,
)

syncUrl(location.href) // initial page load
