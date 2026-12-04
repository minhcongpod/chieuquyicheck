import React, { useState, useRef, useMemo, useEffect, useCallback } from 'react';
import ScoreInputTable from './components/ScoreInputTable';
import ActionToolbar from './components/ActionToolbar';
import HistoryTable from './components/HistoryTable';
import Keyboard from './components/Keyboard';
import DailyStatsDrawer from './components/DailyStatsDrawer';
import { QrTransferModal } from './components/Modals';
import SamEffectOverlay from './components/SamEffectOverlay';
import { useRealtimeGame } from './hooks/useRealtimeGame';
import { getSamRateForWin } from './constants/scoring';
import './style.css';

/**
 * 🎯 QUY TẮC TỰ ĐỘNG ĐIỀN ĐIỂM PHẠT CHO CÁC NGƯỜI CHƠI CÒN LẠI KHI CÓ 1 NGƯỜI THẮNG SÂM:
 * Dựa trên tổng số người chơi có tên trong bàn (loại bỏ các hàng trống), mỗi người còn lại trả 25 điểm:
 * - Bàn 2 người chơi: Khi 1 người nhận +25  -> tự động điền -25 vào người còn lại
 * - Bàn 3 người chơi: Khi 1 người nhận +50  -> tự động điền -25 vào 2 người còn lại
 * - Bàn 4 người chơi: Khi 1 người nhận +75  -> tự động điền -25 vào 3 người còn lại
 * - Bàn 5 người chơi: Khi 1 người nhận +100 -> tự động điền -25 vào 4 người còn lại
 * Mức Cháy (mặc định -20): bàn 2 ghi +20, bàn 3 ghi +40, bàn 4 ghi +60, bàn 5 ghi +80 thì những người còn lại -20.
 * (tổng cân bằng = 0). Khi người thắng Sâm thay đổi điểm hoặc hủy/xóa, tự động dọn dẹp các điểm -25 đã tự điền.
 * Người chơi đang bị khoá (tạm ra ngoài) không được tính vào bàn: bàn 5 khoá 1 người dùng luật bàn 4, v.v.
 */
function applySamAutoFill(prevDeltas, targetPlayerId, newSignedVal, namedPlayers, rules) {
  const updated = { ...prevDeltas };
  const numNamed = (namedPlayers || []).length;
  // Mức mỗi người còn lại phải trả suy ra từ điểm thắng và số người đang chơi (samPoint hoặc |chayPoint|)
  const isSamWin = (score) => getSamRateForWin(numNamed, score, rules) !== null;

  const wasPreviousSam = isSamWin(prevDeltas[targetPlayerId]);
  const previousRate = getSamRateForWin(numNamed, prevDeltas[targetPlayerId], rules);
  const newRate = getSamRateForWin(numNamed, newSignedVal, rules);

  if (newSignedVal === undefined || newSignedVal === null || newSignedVal === 0) {
    delete updated[targetPlayerId];
  } else {
    updated[targetPlayerId] = newSignedVal;
  }

  if (isSamWin(newSignedVal)) {
    // Tự động điền giá trị điểm âm -25 vào ô của các người chơi còn lại có tên trong bàn
    namedPlayers.forEach(p => {
      if (p.id !== targetPlayerId) {
        updated[p.id] = -newRate;
      }
    });
    // Loại bỏ điểm của người không có tên trong bàn (nếu có)
    Object.keys(updated).forEach(id => {
      if (!namedPlayers.some(p => p.id === id)) {
        delete updated[id];
      }
    });
  } else if (wasPreviousSam && !isSamWin(newSignedVal)) {
    // Nếu trước đó là Thắng Sâm mà nay bị thay đổi/xóa/hủy, tự động xóa điểm âm -25 đã tự điền
    namedPlayers.forEach(p => {
      if (p.id !== targetPlayerId && updated[p.id] === -previousRate) {
        delete updated[p.id];
      }
    });
  }

  return updated;
}

export default function App() {
  const {
    players,
    history,
    roundDeltas,
    lockedPlayers,
    setPlayerLocked,
    rules,
    updateRules,
    dailyLedger,
    isViewOnly,
    viewOnlyUrl,
    roomUrl,
    updatePlayerName,
    updateRoundDeltas,
    confirmRound,
    undoRound,
    resetGame,
    resetAllData,
    loadBackups,
    restoreBackup,
    appendLedgerEntry,
    deleteLedgerEntry,
    samCelebration,
    triggerSamCelebration,
    closeSamCelebration
  } = useRealtimeGame();

  // Cho phép kiểm tra và kích hoạt nhanh hiệu ứng Sâm từ dev console hoặc nút bấm
  useEffect(() => {
    window.triggerSamCelebration = triggerSamCelebration;
    return () => {
      delete window.triggerSamCelebration;
    };
  }, [triggerSamCelebration]);

  // Xem trước hiệu ứng Sâm bằng tham số URL (không ảnh hưởng điểm, không ghi lịch sử):
  //   ?previewSam=1                 -> phát hiệu ứng 1 lần khi mở trang
  //   ?previewSam=loop              -> phát lặp lại mỗi 4 giây để duyệt
  //   &name=Tên&points=75           -> tùy chọn tên / điểm truyền vào overlay
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const params = new URLSearchParams(window.location.search);
    const preview = (params.get('previewSam') || '').trim().toLowerCase();
    if (!preview || preview === '0' || preview === 'false') return undefined;
    const name = params.get('name') || 'CHIẾU QUỲ';
    const pts = Number(params.get('points'));
    const points = Number.isFinite(pts) && pts > 0 ? pts : 75;
    const play = () => triggerSamCelebration(name, points);
    const first = setTimeout(play, 600);
    const loop = preview === 'loop' ? setInterval(play, 4000) : null;
    return () => {
      clearTimeout(first);
      if (loop) clearInterval(loop);
    };
    // Chỉ chạy một lần khi mở trang
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Trạng thái bàn phím số (Keyboard) của máy này
  const [activeKeypad, setActiveKeypad] = useState(null); // { player, index, mode: '+' | '-' }
  const [currentKeypadValue, setCurrentKeypadValue] = useState('');

  // Trạng thái mở Bảng thống kê điểm theo ngày
  const [isDailyStatsOpen, setIsDailyStatsOpen] = useState(false);

  // Trạng thái mở Bảng lịch sử điểm phóng to
  const [isHistoryExpanded, setIsHistoryExpanded] = useState(false);

  // Trạng thái Modal QR MoMo
  const [isQrModalOpen, setIsQrModalOpen] = useState(false);

  // Đóng bàn phím và làm sạch dữ liệu tạm khi xem Bảng thống kê hoặc Bảng lịch sử phóng to
  const handleOpenDailyStats = useCallback(() => {
    setActiveKeypad(null);
    setCurrentKeypadValue('');
    setIsDailyStatsOpen(true);
  }, []);

  const handleOpenQrModal = useCallback(() => {
    setActiveKeypad(null);
    setCurrentKeypadValue('');
    setIsQrModalOpen(true);
  }, []);

  // Đóng bàn phím khi chạm vào vùng mờ bên ngoài (giữ nguyên điểm đã nhập)
  const handleCloseKeyboard = useCallback(() => {
    setActiveKeypad(null);
    setCurrentKeypadValue('');
  }, []);

  const handleHistoryExpandChange = useCallback((expanded) => {
    setIsHistoryExpanded(prev => (prev !== expanded ? expanded : prev));
    if (expanded) {
      setActiveKeypad(null);
      setCurrentKeypadValue('');
    }
  }, []);

  // Tự động tắt bàn phím khi bất kỳ bảng nào (Thống kê, Lịch sử phóng to, QR) đang mở hoặc ở chế độ View-Only
  useEffect(() => {
    if (isDailyStatsOpen || isHistoryExpanded || isQrModalOpen || isViewOnly) {
      setActiveKeypad(prev => (prev !== null ? null : prev));
      setCurrentKeypadValue(prev => (prev !== '' ? '' : prev));
    }
  }, [isDailyStatsOpen, isHistoryExpanded, isQrModalOpen, isViewOnly]);

  // Tính tổng điểm tích luỹ qua tất cả các ván đấu đã hoàn thành
  const cumulativeScores = players.reduce((acc, player) => {
    const total = history.reduce((sum, round) => {
      return sum + (round.scores[player.id] || 0);
    }, 0);
    acc[player.id] = total;
    return acc;
  }, {});

  // 🎯 QUY TẮC TỰ ĐỘNG BẬT SÁNG NÚT TÍCH XANH & CỘNG DỒN ĐIỂM CÒN THIẾU
  // Dựa trên số lượng người chơi có tên trong bàn (loại bỏ các hàng trống không có tên)
  // Người chơi đang bị khoá (tạm ra ngoài) coi như không có mặt nên không tính vào bàn
  const isLocked = useCallback((id) => Boolean(lockedPlayers && lockedPlayers[id]), [lockedPlayers]);

  const namedPlayers = useMemo(() => {
    return players.filter(p => (p.name || '').trim() !== '' && !isLocked(p.id));
  }, [players, isLocked]);

  // Danh sách người chơi có thể nhập điểm (dùng khi chuyển nhanh bằng Tab / mũi tên)
  const playablePlayers = useMemo(() => players.filter(p => !isLocked(p.id)), [players, isLocked]);

  const numNamed = namedPlayers.length;

  // Kiểm tra có bất kỳ thay đổi nào để cho phép Reset (Disable khi chưa có thay đổi nào)
  const canReset = useMemo(() => {
    // 1. Đã có ván đấu trong lịch sử
    if (history && history.length > 0) return true;

    // 2. Đang có điểm nhập dở trên bàn phím cho ván hiện tại
    if (roundDeltas && Object.values(roundDeltas).some(v => v !== 0 && v !== undefined && v !== null && v !== '')) {
      return true;
    }

    // 3. Có điểm tích luỹ khác 0
    if (cumulativeScores && Object.values(cumulativeScores).some(s => s !== 0)) {
      return true;
    }

    return false;
  }, [history, roundDeltas, cumulativeScores]);

  // Cập nhật tên người chơi (đồng bộ realtime)
  const handleUpdatePlayerName = (id, newName) => {
    updatePlayerName(id, newName);
  };

  // Khoá / mở khoá người chơi (bấm giữ 1 giây vào tên hoặc icon khoá)
  const handleSetPlayerLocked = useCallback((player, locked) => {
    if (!player) return;
    if (locked) {
      // Người bị khoá không có điểm trong ván đang nhập
      updateRoundDeltas(prev => {
        if (!prev || prev[player.id] === undefined) return prev;
        const next = { ...prev };
        delete next[player.id];
        return next;
      });
      setActiveKeypad(prev => (prev && prev.player && prev.player.id === player.id ? null : prev));
      setCurrentKeypadValue('');
    }
    setPlayerLocked(player.id, locked);
  }, [setPlayerLocked, updateRoundDeltas]);

  // Mở bàn phím số khi bấm nút - hoặc + ở hàng người chơi
  const handleOpenKeyboard = (player, mode) => {
    if (isDailyStatsOpen || isHistoryExpanded || isQrModalOpen) return;
    if (!player || isLocked(player.id)) return;
    const playerIndex = players.findIndex(p => p.id === player.id);
    setActiveKeypad({
      player,
      index: playerIndex,
      mode
    });
    // Lấy giá trị hiện có của người này trong ván nếu có
    const existingDelta = roundDeltas[player.id];
    if (existingDelta !== undefined && existingDelta !== 0) {
      const num = Math.abs(existingDelta);
      const updatedDelta = mode === '+' ? num : -num;
      if (updatedDelta !== existingDelta) {
        updateRoundDeltas(prev => applySamAutoFill(prev, player.id, updatedDelta, namedPlayers, rules));
      }
      setCurrentKeypadValue(String(num));
    } else {
      setCurrentKeypadValue('');
    }
  };

  // Xử lý bấm số trên bàn phím: Cập nhật trực tiếp điểm vào roundDeltas và phát sóng realtime
  const handleKeypadNumber = useCallback((digit) => {
    if (!activeKeypad || digit === '') return;
    setCurrentKeypadValue(prev => {
      let nextVal;
      if (prev === '0' || prev === '') {
        nextVal = digit;
      } else if (prev.length >= 3) {
        return prev; // Giới hạn tối đa 3 chữ số (ví dụ: 100, 999)
      } else {
        nextVal = prev + digit;
      }

      const num = parseInt(nextVal, 10);
      const signedVal = activeKeypad.mode === '+' ? num : -num;
      updateRoundDeltas(prevDeltas => applySamAutoFill(prevDeltas, activeKeypad.player.id, signedVal, namedPlayers, rules));

      return nextVal;
    });
  }, [activeKeypad, namedPlayers, rules, updateRoundDeltas]);

  // Xử lý bấm phím Xóa (Backspace): Cập nhật trực tiếp điểm và phát sóng realtime
  const handleKeypadBackspace = useCallback(() => {
    if (!activeKeypad) return;
    setCurrentKeypadValue(prev => {
      if (prev.length <= 1) {
        updateRoundDeltas(prevDeltas => applySamAutoFill(prevDeltas, activeKeypad.player.id, null, namedPlayers, rules));
        return '';
      }
      const nextVal = prev.slice(0, -1);
      const num = parseInt(nextVal, 10);
      const signedVal = activeKeypad.mode === '+' ? num : -num;
      updateRoundDeltas(prevDeltas => applySamAutoFill(prevDeltas, activeKeypad.player.id, signedVal, namedPlayers, rules));
      return nextVal;
    });
  }, [activeKeypad, namedPlayers, rules, updateRoundDeltas]);

  // Hủy thao tác nhập [✕ màu đỏ]: Xóa dữ liệu tạm, hoàn nguyên ô về + hoặc -, thoát focus và đóng bàn phím
  const handleKeypadCancel = useCallback(() => {
    if (activeKeypad && activeKeypad.player) {
      updateRoundDeltas(prevDeltas => applySamAutoFill(prevDeltas, activeKeypad.player.id, null, namedPlayers, rules));
    }
    setActiveKeypad(null);
    setCurrentKeypadValue('');
  }, [activeKeypad, namedPlayers, rules, updateRoundDeltas]);

  // Danh sách người chơi có tên được nhập điểm âm (< 0)
  const negativeNamedPlayers = useMemo(() => {
    return namedPlayers.filter(p => {
      const delta = roundDeltas[p.id];
      return delta !== undefined && typeof delta === 'number' && delta < 0;
    });
  }, [namedPlayers, roundDeltas]);

  // Danh sách người chơi có tên được nhập điểm dương (> 0)
  const positiveNamedPlayers = useMemo(() => {
    return namedPlayers.filter(p => {
      const delta = roundDeltas[p.id];
      return delta !== undefined && typeof delta === 'number' && delta > 0;
    });
  }, [namedPlayers, roundDeltas]);

  // TH1: Quy tắc tự động cân bằng khi có (numNamed - 1) người điểm âm (Bàn 2 đến 5 người)
  // và người còn lại chưa nhập điểm
  const isNegativeAutoBalance = useMemo(() => {
    if (numNamed < 2 || numNamed > 5) return false;
    if (negativeNamedPlayers.length !== numNamed - 1) return false;
    const remaining = namedPlayers.find(p => !negativeNamedPlayers.some(neg => neg.id === p.id));
    if (!remaining) return false;
    const remainingDelta = roundDeltas[remaining.id];
    return remainingDelta === undefined || remainingDelta === 0;
  }, [numNamed, negativeNamedPlayers, namedPlayers, roundDeltas]);

  // TH2: Bổ sung cho Bàn 2 người chơi: 1 trong 2 người nhập điểm dương (> 0), người còn lại chưa nhập điểm
  const isTwoPlayerPositiveAutoBalance = useMemo(() => {
    if (numNamed !== 2) return false;
    if (positiveNamedPlayers.length !== 1) return false;
    const posPlayer = positiveNamedPlayers[0];
    const remaining = namedPlayers.find(p => p.id !== posPlayer.id);
    if (!remaining) return false;
    const remainingDelta = roundDeltas[remaining.id];
    return remainingDelta === undefined || remainingDelta === 0;
  }, [numNamed, positiveNamedPlayers, namedPlayers, roundDeltas]);

  // Đủ điều kiện tự động cân bằng điểm
  const isAutoBalanceEligible = isNegativeAutoBalance || isTwoPlayerPositiveAutoBalance;

  // Người chơi còn lại nhận điểm tự động bù
  const remainingPlayer = useMemo(() => {
    if (!isAutoBalanceEligible) return null;
    if (isTwoPlayerPositiveAutoBalance) {
      const posPlayer = positiveNamedPlayers[0];
      return namedPlayers.find(p => p.id !== posPlayer.id) || null;
    }
    if (isNegativeAutoBalance) {
      return namedPlayers.find(p => !negativeNamedPlayers.some(neg => neg.id === p.id)) || null;
    }
    return null;
  }, [isAutoBalanceEligible, isTwoPlayerPositiveAutoBalance, isNegativeAutoBalance, positiveNamedPlayers, namedPlayers, negativeNamedPlayers]);

  // Điểm tự động bù cho người chơi còn lại:
  // - Nếu N-1 người âm: tổng điểm âm đảo dấu thành dương (+)
  // - Nếu bàn 2 người có 1 người dương: điểm dương đảo dấu thành âm (-)
  const autoBalancedScore = useMemo(() => {
    if (!isAutoBalanceEligible) return 0;
    if (isTwoPlayerPositiveAutoBalance) {
      const posScore = roundDeltas[positiveNamedPlayers[0]?.id] || 0;
      return -posScore;
    }
    if (isNegativeAutoBalance) {
      const sumNeg = negativeNamedPlayers.reduce((sum, p) => sum + (roundDeltas[p.id] || 0), 0);
      return -sumNeg;
    }
    return 0;
  }, [isAutoBalanceEligible, isTwoPlayerPositiveAutoBalance, isNegativeAutoBalance, positiveNamedPlayers, roundDeltas, negativeNamedPlayers]);

  const autoBalanceInfo = useMemo(() => {
    if (!isAutoBalanceEligible || !remainingPlayer) return null;
    return {
      playerId: remainingPlayer.id,
      score: autoBalancedScore
    };
  }, [isAutoBalanceEligible, remainingPlayer, autoBalancedScore]);

  // Kiểm tra điều kiện chốt ván:
  // 1. Thủ công: Tổng điểm đã bằng 0 và có ít nhất 1 người nhập điểm khác 0
  // 2. Tự động: Đủ điều kiện tự động cân bằng (N - 1 người âm hoặc bàn 2 người có 1 người dương)
  const currentSumTotal = playablePlayers.reduce((sum, p) => sum + (roundDeltas[p.id] || 0), 0);
  const hasEnteredScore = playablePlayers.some(p => roundDeltas[p.id] !== undefined && roundDeltas[p.id] !== 0);
  const isManuallyBalanced = currentSumTotal === 0 && hasEnteredScore;
  const canConfirmRound = isManuallyBalanced || isAutoBalanceEligible;

  // Tổng điểm hiển thị trên thanh ActionToolbar (hiển thị 0 khi tự động cân bằng điểm)
  const effectiveSumTotal = isAutoBalanceEligible ? 0 : currentSumTotal;

  // Chốt ván và lưu điểm vào lịch sử, phát sóng đồng bộ cho toàn bộ máy
  const handleConfirmRound = () => {
    if (!canConfirmRound) return;

    // Chuẩn bị điểm số của từng người chơi cho ván đấu
    const finalScores = { ...roundDeltas };

    // Nếu đủ điều kiện tự động cân bằng: gán tổng điểm bù cho người chơi còn lại
    if (isAutoBalanceEligible && remainingPlayer) {
      finalScores[remainingPlayer.id] = autoBalancedScore;
    }

    // Sao chép lại chính xác các giá trị người chơi thực tế đang nhập (draft inputs)
    const cleanRawDeltas = { ...roundDeltas };

    // Loại bỏ điểm rác nếu có trên các hàng trống không có tên
    if (numNamed > 0) {
      players.forEach(p => {
        if (!p.name || !p.name.trim()) {
          delete finalScores[p.id];
          delete cleanRawDeltas[p.id];
        }
      });
    }

    // Người đang bị khoá không có điểm trong ván này
    players.forEach(p => {
      if (isLocked(p.id)) {
        delete finalScores[p.id];
        delete cleanRawDeltas[p.id];
      }
    });

    // Tạo ván mới và phát sóng đồng bộ (lưu cả finalScores và rawDeltas)
    const nextRoundNumber = history.length + 1;
    const newRound = {
      id: `round-${Date.now()}`,
      roundNumber: nextRoundNumber,
      scores: finalScores,
      rawDeltas: cleanRawDeltas,
      timestamp: Date.now()
    };

    confirmRound(newRound);
    setActiveKeypad(null);
    setCurrentKeypadValue('');
  };

  // Hiệu ứng phát sáng / nhấn phím ảo khi gõ từ bàn phím vật lý
  const [pressedKey, setPressedKey] = useState(null);
  const pressedKeyTimerRef = useRef(null);

  const triggerKeyFeedback = useCallback((key) => {
    if (pressedKeyTimerRef.current) clearTimeout(pressedKeyTimerRef.current);
    setPressedKey(key);
    pressedKeyTimerRef.current = setTimeout(() => {
      setPressedKey(null);
    }, 160);
  }, []);

  useEffect(() => {
    const handleKeyUp = () => {
      if (pressedKeyTimerRef.current) clearTimeout(pressedKeyTimerRef.current);
      pressedKeyTimerRef.current = setTimeout(() => {
        setPressedKey(null);
      }, 50);
    };
    window.addEventListener('keyup', handleKeyUp);
    return () => window.removeEventListener('keyup', handleKeyUp);
  }, []);

  // ⌨️ Lắng nghe sự kiện bàn phím cứng trên PC/Laptop để nhập điểm siêu tốc
  useEffect(() => {
    const handleKeyDown = (e) => {
      // 1. Không can thiệp nếu người dùng đang nhập tên người chơi (input text)
      const tag = e.target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || e.target?.isContentEditable) {
        return;
      }

      // 2. Không xử lý nếu ở chế độ View-Only hoặc đang mở modal khác
      if (isViewOnly || isDailyStatsOpen || isHistoryExpanded || isQrModalOpen) {
        return;
      }

      // 3. Khi bàn phím số đang mở
      if (activeKeypad) {
        // Phím số từ 0 đến 9 (cả hàng số chính và Numpad)
        if (/^[0-9]$/.test(e.key)) {
          e.preventDefault();
          triggerKeyFeedback(e.key);
          handleKeypadNumber(e.key);
          return;
        }

        // Phím dấu trừ (-) để đổi sang mode trừ
        if (e.key === '-' || e.code === 'Minus' || e.code === 'NumpadSubtract') {
          e.preventDefault();
          if (activeKeypad.mode !== '-') {
            setActiveKeypad(prev => ({ ...prev, mode: '-' }));
            const num = parseInt(currentKeypadValue, 10);
            if (!isNaN(num) && num !== 0) {
              updateRoundDeltas(prev => applySamAutoFill(prev, activeKeypad.player.id, -num, namedPlayers, rules));
            }
          }
          return;
        }

        // Phím dấu cộng (+) để đổi sang mode cộng
        if (e.key === '+' || e.code === 'NumpadAdd' || (e.shiftKey && e.code === 'Equal')) {
          e.preventDefault();
          if (activeKeypad.mode !== '+') {
            setActiveKeypad(prev => ({ ...prev, mode: '+' }));
            const num = parseInt(currentKeypadValue, 10);
            if (!isNaN(num) && num !== 0) {
              updateRoundDeltas(prev => applySamAutoFill(prev, activeKeypad.player.id, num, namedPlayers, rules));
            }
          }
          return;
        }

        // Phím Backspace: Xóa lùi ký tự cuối cùng
        if (e.key === 'Backspace') {
          e.preventDefault();
          triggerKeyFeedback('backspace');
          handleKeypadBackspace();
          return;
        }

        // Phím Escape (Esc): Hủy thao tác nhập và thoát (tương đương nút 'X' đỏ)
        if (e.key === 'Escape') {
          e.preventDefault();
          triggerKeyFeedback('cancel');
          handleKeypadCancel();
          return;
        }

        // Phím Enter hoặc NumpadEnter: Đóng bàn phím và xác nhận số điểm đã gõ
        if (e.key === 'Enter') {
          e.preventDefault();
          handleCloseKeyboard();
          return;
        }

        // Phím Tab hoặc Mũi tên Xuống: Di chuyển nhanh sang người chơi kế tiếp
        if (e.key === 'Tab' || e.key === 'ArrowDown') {
          e.preventDefault();
          if (playablePlayers.length === 0) return;
          const curIdx = playablePlayers.findIndex(p => p.id === activeKeypad.player.id);
          const nextIdx = (curIdx + 1) % playablePlayers.length;
          handleOpenKeyboard(playablePlayers[nextIdx], activeKeypad.mode);
          return;
        }

        // Phím Shift + Tab hoặc Mũi tên Lên: Di chuyển về người chơi trước
        if ((e.shiftKey && e.key === 'Tab') || e.key === 'ArrowUp') {
          e.preventDefault();
          if (playablePlayers.length === 0) return;
          const curIdx = playablePlayers.findIndex(p => p.id === activeKeypad.player.id);
          const prevIdx = curIdx <= 0 ? playablePlayers.length - 1 : curIdx - 1;
          handleOpenKeyboard(playablePlayers[prevIdx], activeKeypad.mode);
          return;
        }
      } else {
        // Khi bàn phím chưa mở: Nếu ván đã đủ điều kiện chốt (tổng bằng 0 và có điểm), gõ Enter để chốt ván ngay
        if (e.key === 'Enter' && canConfirmRound) {
          e.preventDefault();
          handleConfirmRound();
          return;
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeKeypad,
    currentKeypadValue,
    isViewOnly,
    isDailyStatsOpen,
    isHistoryExpanded,
    isQrModalOpen,
    canConfirmRound,
    players,
    playablePlayers,
    namedPlayers,
    rules,
    handleKeypadNumber,
    handleKeypadBackspace,
    handleKeypadCancel,
    handleCloseKeyboard,
    handleConfirmRound,
    updateRoundDeltas
  ]);

  // Xử lý xác nhận Reset trận đấu (đồng bộ realtime)
  const handleResetConfirm = () => {
    resetGame();
    setActiveKeypad(null);
    setCurrentKeypadValue('');
  };

  // Xử lý Hoàn tác (Undo) theo cơ chế Khôi phục trạng thái (Restore Input State) (đồng bộ realtime)
  const handleUndoConfirm = () => {
    if (history.length === 0) return;
    undoRound();
    setActiveKeypad(null);
    setCurrentKeypadValue('');
  };

  // Xử lý khi bấm nút "CHỐT SỔ" tại Bảng lịch sử điểm:
  // - Kiểm tra trùng lặp (Deduplication): Quét danh sách người chơi mới và so sánh với Master List hiện đang có trong bảng thống kê
  // - Cập nhật dữ liệu cho người cũ (Merge): Nếu tên đã tồn tại, không tạo thêm cột mới, lưu điểm theo tên để cộng dồn
  // - Thêm cột mới vào bên phải cho người mới: Nếu chưa có trong Master List, đẩy vào cuối mảng để xuất hiện ở ngoài cùng bên phải
  const handleChotSo = () => {
    const nextRoundIndex = (dailyLedger?.length || 0) + 1;
    const now = new Date();
    const dateLabel = `${now.getDate()}/${now.getMonth() + 1}`;
    const label = dateLabel;

    // 1. Quét Master List hiện tại từ dailyLedger
    const masterListNames = [];
    (dailyLedger || []).forEach((entry) => {
      if (entry.playersInfo && Array.isArray(entry.playersInfo)) {
        entry.playersInfo.forEach((p) => {
          const n = (p.name || p.id || '').trim().toUpperCase();
          if (n && !masterListNames.includes(n)) {
            masterListNames.push(n);
          }
        });
      }
    });

    // 2. Chuẩn hoá danh sách người chơi hiện tại ở bàn đấu
    const sessionScores = {};
    const playersInfo = [];
    const seenNamesInRound = new Set();

    players.forEach((p, idx) => {
      const rawName = (p.name && p.name.trim()) ? p.name.trim() : '';
      const score = cumulativeScores[p.id] || 0;

      // Bỏ qua các hàng trống hoàn toàn (tên rỗng và điểm bằng 0)
      if (!rawName && score === 0) return;

      let displayName = rawName ? rawName.toUpperCase() : `NGƯỜI CHƠI ${idx + 1}`;

      // Đảm bảo không trùng tên nếu tại bàn có 2 người đặt cùng tên
      if (seenNamesInRound.has(displayName)) {
        displayName = `${displayName}_${idx + 1}`;
      }
      seenNamesInRound.add(displayName);

      // Lưu điểm duy nhất theo tên chuẩn displayName (không lưu thêm p.id tránh sinh cột trùng)
      sessionScores[displayName] = score;

      playersInfo.push({
        id: displayName,
        name: displayName,
        color: p.color
      });

      // Nếu là người mới chưa có trong Master List, ghi nhận tiếp vào danh sách
      if (!masterListNames.includes(displayName)) {
        masterListNames.push(displayName);
      }
    });

    const newEntry = {
      id: `ledger-${Date.now()}`,
      roundIndex: nextRoundIndex,
      label,
      dateStr: dateLabel,
      timestamp: Date.now(),
      playersInfo,
      scores: sessionScores
    };

    // Thêm lần chốt sổ mới vào cuối sổ (không ghi đè lần chốt sổ máy khác vừa thêm)
    appendLedgerEntry(newEntry);
  };

  // Kiểm tra bàn phím số có đang mở hay không (tắt nếu ở quyền View-Only)
  const isKeyboardOpen = Boolean(activeKeypad && !isDailyStatsOpen && !isHistoryExpanded && !isQrModalOpen && !isViewOnly);

  return (
    <div className="app-screen">
      {/* 1. Phần bảng điểm nhập liệu 5 người chơi (Khu vực trên cùng) */}
      <ScoreInputTable
        players={players}
        cumulativeScores={cumulativeScores}
        roundDeltas={roundDeltas}
        dailyLedger={dailyLedger}
        activeKeypad={!isKeyboardOpen ? null : activeKeypad}
        onUpdatePlayerName={handleUpdatePlayerName}
        onOpenKeyboard={handleOpenKeyboard}
        lockedPlayers={lockedPlayers}
        onSetPlayerLocked={handleSetPlayerLocked}
        isViewOnly={isViewOnly}
        autoBalanceInfo={autoBalanceInfo}
      />

      {/* 2. Hàng 4 nút chức năng: Tích xanh - Quay lại - Thống kê - QR code (Hoặc nút VIEW ONLY nếu ở chế độ xem) */}
      <ActionToolbar
        sumTotal={effectiveSumTotal}
        canConfirm={canConfirmRound}
        onConfirmRound={handleConfirmRound}
        onUndoConfirm={handleUndoConfirm}
        onUndoClick={handleUndoConfirm}
        onLedgerClick={handleOpenDailyStats}
        onQrClick={handleOpenQrModal}
        canUndo={history.length > 0}
        hasLedger={Boolean(dailyLedger && dailyLedger.length > 0)}
        isViewOnly={isViewOnly}
        viewOnlyUrl={viewOnlyUrl}
        isAutoBalanced={isAutoBalanceEligible}
      />

      {/* 3. Bảng lịch sử điểm mỗi ván đấu (Ẩn hoàn toàn khi mở bàn phím để đỡ rối mắt) */}
      <HistoryTable
        players={players}
        history={history}
        cumulativeScores={cumulativeScores}
        onChotSo={handleChotSo}
        canReset={canReset}
        onResetConfirm={handleResetConfirm}
        onExpandChange={handleHistoryExpandChange}
        isViewOnly={isViewOnly}
        onTriggerSamCelebration={triggerSamCelebration}
        rules={rules}
      />

      {/* Vùng mờ nền khi mở bàn phím (Blur Background) - Chạm vào để đóng bàn phím */}
      {isKeyboardOpen && (
        <div
          className="keyboard-dismiss-backdrop"
          onClick={handleCloseKeyboard}
          title="Chạm vào vùng mờ để đóng bàn phím"
        />
      )}

      {/* 4. Bàn phím số tương tác theo thiết kế ở ảnh số 2 (Tắt hoàn toàn khi xem bảng thống kê, bảng lịch sử phóng to hoặc View-Only) */}
      {isKeyboardOpen && (
        <Keyboard
          activePlayer={activeKeypad.player}
          onNumberClick={handleKeypadNumber}
          onBackspace={handleKeypadBackspace}
          onCancel={handleKeypadCancel}
          pressedKey={pressedKey}
        />
      )}

      {/* 5. Bảng thống kê điểm theo ngày (Daily Stats Ledger) */}
      <DailyStatsDrawer
        isOpen={isDailyStatsOpen}
        onClose={() => setIsDailyStatsOpen(false)}
        players={players}
        dailyLedger={dailyLedger}
        onDeleteLedgerEntry={deleteLedgerEntry}
        isViewOnly={isViewOnly}
      />

      {/* 6. Cửa sổ Popup Mã QR Quỹ Chiếu Quỷ & Link Bàn Chơi */}
      <QrTransferModal
        isOpen={isQrModalOpen}
        onClose={() => setIsQrModalOpen(false)}
        roomUrl={roomUrl}
        rules={rules}
        onSaveRules={updateRules}
        onResetAll={resetAllData}
        onLoadBackups={loadBackups}
        onRestoreBackup={restoreBackup}
      />

      {/* 7. Hiệu ứng hoạt ảnh bùng nổ khi hô Sâm thành công */}
      <SamEffectOverlay
        isOpen={samCelebration.isOpen}
        winnerName={samCelebration.winnerName}
        points={samCelebration.points}
        onClose={closeSamCelebration}
      />
    </div>
  );
}
