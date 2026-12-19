'use strict';

(function () {
  const input = document.querySelector('[data-comment-input]');
  if (input) {
    const counter = document.querySelector('[data-comment-count]');
    const form = input.closest('form');

    function update() {
      if (counter) counter.textContent = String(input.value.length);
      input.style.height = 'auto';
      input.style.height = `${Math.max(input.scrollHeight, 132)}px`;
    }

    input.addEventListener('input', update);
    input.addEventListener('change', update);
    update();

    input.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        if (form && typeof form.requestSubmit === 'function') {
          form.requestSubmit();
        } else if (form) {
          form.submit();
        }
      }
    });
  }

  const deleteForm = document.querySelector('[data-delete-account-form]');
  if (deleteForm) {
    deleteForm.addEventListener('submit', (event) => {
      const passwordInput = deleteForm.querySelector('[data-delete-password]');
      if (!passwordInput || passwordInput.value) return;

      const password = window.prompt('请输入登录密码以永久注销账号：');
      if (password === null || password === '') {
        event.preventDefault();
        return;
      }
      passwordInput.value = password;
    });
  }

  const avatarForm = document.querySelector('[data-avatar-form]');
  if (avatarForm) {
    const fileInput = avatarForm.querySelector('[data-avatar-file]');
    const avatarValue = avatarForm.querySelector('[data-avatar-value]');

    if (fileInput && avatarValue) {
      fileInput.addEventListener('change', () => {
        const file = fileInput.files && fileInput.files[0];
        if (!file) return;

        if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) {
          window.alert('请选择 PNG、JPG、GIF 或 WebP 图片。');
          fileInput.value = '';
          return;
        }
        if (file.size > 2 * 1024 * 1024) {
          window.alert('头像不能超过 2MB。');
          fileInput.value = '';
          return;
        }

        const reader = new FileReader();
        reader.onload = () => {
          avatarValue.value = String(reader.result || '');
          if (!avatarValue.value) return;
          if (typeof avatarForm.requestSubmit === 'function') {
            avatarForm.requestSubmit();
          } else {
            avatarForm.submit();
          }
        };
        reader.readAsDataURL(file);
      });
    }
  }

  // 健身记录：图片 OCR + 文本解析回填
  const METRICS = [
    { key: 'bodyFat', label: '体脂率', aliases: ['身体脂肪率', '体脂肪率', '体脂率', 'fat', 'bf%'], min: 1, max: 80 },
    { key: 'visceralFat', label: '内脏脂肪', aliases: ['内脏脂肪', '内脏脂肪等级', 'visceral'], min: 0, max: 30 },
    { key: 'waistHipRatio', label: '腰臀脂肪比', aliases: ['腰臀脂肪比', '腰臀比', '腰臀', 'whr', 'w/h', 'waist'], min: 0.3, max: 3 },
    { key: 'skeletalMuscle', label: '骨骼肌', aliases: ['骨骼肌', '骨骼肌量', 'skeletal'], min: 5, max: 100 },
    { key: 'robustIndex', label: '健壮指数', aliases: ['健壮指数', '健壮', 'robust'], min: 5, max: 50 },
    { key: 'bmi', label: 'BMI', aliases: ['bmi', '身体质量指数', '体质指数'], min: 8, max: 70 },
    { key: 'calcium', label: '钙质', aliases: ['钙质', '血钙', '钙', 'calcium'], min: 0, max: 10 },
    { key: 'basalMetabolism', label: '基础代谢', aliases: ['基础代谢', '基础代谢率', 'bmr', 'basal'], min: 300, max: 6000 },
    { key: 'totalEnergyExpenditure', label: '总能量消耗', aliases: ['总能量消耗', '每日能量消耗', '能量消耗', '总消耗', 'tdee', 'total energy'], min: 500, max: 9000 },
    { key: 'bodyAge', label: '身体年龄', aliases: ['身体年龄', '身体年令', '体龄', 'body age'], min: 5, max: 100 },
    { key: 'bodyScore', label: '身体评分', aliases: ['评分', '得分', '健康评分', '综合评分', 'score'], min: 0, max: 100 },
    { key: 'weight', label: '体重', aliases: ['体重', 'weight'], min: 20, max: 300 },
    { key: 'fatMass', label: '脂肪量', aliases: ['脂肪量', '脂肪重量', 'fat mass'], min: 0, max: 100 },
    { key: 'leanMass', label: '去脂体重', aliases: ['去脂体重', '瘦体重', 'lean mass'], min: 20, max: 300 },
    { key: 'boneMass', label: '骨质', aliases: ['骨质', '骨量', 'bone mass'], min: 0.5, max: 10 },
    { key: 'muscleMass', label: '肌肉量', aliases: ['肌肉量', '肌肉重量', 'muscle mass'], min: 5, max: 100 },
    { key: 'protein', label: '蛋白质', aliases: ['蛋白质', 'protein'], min: 1, max: 50 },
    { key: 'bodyWater', label: '身体水分', aliases: ['身体水分', '水分', 'body water'], min: 10, max: 100 },
  ];

  const BODY_TYPES = ['健壮', '强壮', '壮硕', '偏胖', '矫健', '匀称', '肥胖', '严重肥胖', '消瘦', '偏瘦', '虚胖', '严重虚胖'];

  // 将 OCR 常见混淆字符与全角字符归一化
  function normalizeOcrText(text) {
    return String(text || '')
      .replace(/[\uFF10-\uFF19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
      .replace(/[\uFF21-\uFF3A\uFF41-\uFF5A]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
      .replace(/\uFF0E/g, '.')
      .replace(/\uFF1A/g, ':')
      .replace(/\uFF0C/g, ',')
      .replace(/\u3002/g, '.')
      .replace(/\uFF05/g, '%')
      .replace(/[ \t]+/g, ' ');
  }

  // 计算两个字符串编辑距离，用于标签模糊匹配
  function editDistance(a, b) {
    const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i += 1) {
      const curr = [i];
      for (let j = 1; j <= b.length; j += 1) {
        curr[j] = Math.min(
          prev[j] + 1,
          curr[j - 1] + 1,
          prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
        );
      }
      for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j];
    }
    return prev[b.length];
  }

  // 计算两个字符串共有的字符数（按字符计次），用于中文标签的容错匹配
  function commonChars(a, b) {
    const counts = {};
    for (const ch of b) counts[ch] = (counts[ch] || 0) + 1;
    let common = 0;
    for (const ch of a) {
      if (counts[ch] > 0) {
        common += 1;
        counts[ch] -= 1;
      }
    }
    return common;
  }

  // 在一行内找出所有指标的标签位置，返回 [{key, start, end}]
  // 先收集所有候选，再按「更长更具体的标签优先」消除重叠，避免「内脏脂肪」被「脂肪率」抢占
  function findLabelsInLine(line) {
    const lower = line.toLowerCase();
    const candidates = [];
    for (const metric of METRICS) {
      let best = null;
      for (const alias of metric.aliases) {
        const isLatin = /^[a-z0-9]+(?:[ /][a-z0-9]+)*$/.test(alias);
        let hit = null;
        if (isLatin) {
          const pattern = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
          const match = lower.match(new RegExp(`(^|[^a-z0-9])(${pattern})([^a-z0-9]|$)`, 'i'));
          if (match) hit = { start: match.index + match[1].length, length: match[2].length, exact: true };
        } else {
          const needle = alias.replace(/[^\u4e00-\u9fa5]/g, '');
          if (!needle) continue;
          const need = needle.length <= 2 ? needle.length : needle.length <= 4 ? needle.length - 1 : needle.length - 2;
          for (let i = 0; i + needle.length <= line.length; i += 1) {
            const chunk = line.slice(i, i + needle.length).replace(/[^\u4e00-\u9fa5]/g, '');
            if (chunk.length !== needle.length) continue;
            const exact = chunk === needle;
            if (!exact && commonChars(chunk, needle) < need) continue;
            if (exact || !hit || (hit.exact && !exact ? false : true)) {
              hit = { start: i, length: needle.length, exact };
            }
            if (exact) break;
          }
        }
        if (hit && (!best || (hit.exact && !best.exact) || (hit.exact === best.exact && hit.length > best.end - best.start))) {
          best = { key: metric.key, start: hit.start, end: hit.start + hit.length, exact: hit.exact };
        }
      }
      if (best) candidates.push(best);
    }

    // 精确匹配优先，其次更长更具体的标签，互不重叠
    const chosen = [];
    const ordered = candidates.slice().sort((a, b) =>
      (Number(b.exact) - Number(a.exact)) || (b.end - b.start) - (a.end - a.start) || a.start - b.start);
    for (const candidate of ordered) {
      const overlaps = chosen.some((item) => candidate.start < item.end && candidate.end > item.start);
      if (!overlaps) chosen.push(candidate);
    }
    return chosen.sort((a, b) => a.start - b.start);
  }

  function numberInRange(segment, metric) {
    const matches = String(segment).match(/-?\d+(?:\.\d+)?/g);
    if (!matches) return null;
    for (const raw of matches) {
      const value = Number(raw);
      if (Number.isFinite(value) && value >= metric.min && value <= metric.max) return value;
    }
    return null;
  }

  // 体型只取明确标注或唯一出现的选项，避免把未选中的候选列表当成结果
  function parseBodyType(text) {
    const normalized = normalizeOcrText(text);
    const candidates = BODY_TYPES.slice().sort((a, b) => b.length - a.length);
    const patterns = [
      /(?:选中|当前|识别)?体型\s*[:：]\s*([^\s,，。;；]+)/g,
      /(?:体型分析|体型)\s*(?:结果|选中)?\s*[:：]\s*([^\s,，。;；]+)/g,
      /选中\s*[:：]\s*([^\s,，。;；]+)/g,
    ];
    for (const pattern of patterns) {
      for (const match of normalized.matchAll(pattern)) {
        const hit = candidates.find((type) =>
          match[1].includes(type) && !(type === '健壮' && match[1].includes('指数')));
        if (hit) return hit;
      }
    }

    const exact = [];
    normalized.split(/\r?\n/).forEach((rawLine) => {
      const line = rawLine.trim().replace(/[^\u4e00-\u9fa5]/g, '');
      if (!line) return;
      const hit = candidates.find((type) => type === line);
      if (hit) exact.push(hit);
    });
    return exact.length === 1 ? exact[0] : null;
  }

  function extractNumbers(line) {
    const matches = String(line || '').match(/-?\d+(?:\.\d+)?/g);
    return matches ? matches.map(Number).filter(Number.isFinite) : [];
  }

  function stripRanges(line) {
    return String(line || '').replace(/[（(][^）)]*\d+(?:\.\d+)?(?:\s*[-~～至]\s*|\s+)\d+(?:\.\d+)?[^）)]*[）)]/g, ' ');
  }

  // 解析体测文字：支持同行多指标、标签与数值按列排列、全角与错字
  function parseFitnessText(text) {
    const normalized = normalizeOcrText(text);
    const lines = normalized.split(/\r?\n/).map(stripRanges);
    const found = {};
    const map = {};
    const consumed = new Set();
    for (const metric of METRICS) map[metric.key] = metric;

    for (let i = 0; i < lines.length; i += 1) {
      if (consumed.has(i)) continue;
      const line = lines[i];
      if (/调节|建议|参考/.test(line)) continue;
      const labels = findLabelsInLine(line);
      if (!labels.length) continue;

      const nextIndex = i + 1;
      const nextLine = lines[nextIndex];
      const nextNumbers = nextLine && !consumed.has(nextIndex) && !findLabelsInLine(nextLine).length
        ? extractNumbers(nextLine)
        : [];

      // 表格型 OCR：标签在同一行、数值在下一行时按列对应，避免 BMI 拿到别的指标数值
      if (labels.length > 1 && nextNumbers.length >= labels.length) {
        labels.forEach((label, index) => {
          const metric = map[label.key];
          if (!metric || found[label.key] !== undefined) return;
          const value = nextNumbers[index];
          if (Number.isFinite(value) && value >= metric.min && value <= metric.max) {
            found[label.key] = value;
          }
        });
        consumed.add(nextIndex);
        continue;
      }

      for (let j = 0; j < labels.length; j += 1) {
        const label = labels[j];
        const metric = map[label.key];
        if (found[label.key] !== undefined) continue;
        const nextStart = j + 1 < labels.length ? labels[j + 1].start : line.length;
        let value = numberInRange(line.slice(label.end, nextStart), metric);
        if (value === null) {
          const prevEnd = j > 0 ? labels[j - 1].end : 0;
          value = numberInRange(line.slice(prevEnd, label.start), metric);
        }
        if (value === null && i + 1 < lines.length) {
          const nextLabels = findLabelsInLine(lines[i + 1]);
          if (!nextLabels.length) value = numberInRange(lines[i + 1], metric);
        }
        if (value !== null) found[label.key] = value;
      }
    }
    if (found.bodyAge === undefined) {
      const ageLine = lines.find((line) =>
        /年龄|体龄|body\s*age/i.test(line) && !/性别|身高/.test(line) && /\d/.test(line));
      const ageMatch = ageLine && ageLine.match(/(\d+(?:\.\d+)?)/);
      const ageValue = ageMatch ? Number(ageMatch[1]) : NaN;
      if (Number.isFinite(ageValue) && ageValue >= 5 && ageValue <= 100) found.bodyAge = ageValue;
    }
    const bodyType = parseBodyType(normalized);
    if (bodyType) found.bodyType = bodyType;
    return found;
  }

  // 从识别文字中解析测量时间，返回「YYYY年M月D日 HH:mm」格式
  function parseRecordedAt(text) {
    const normalized = normalizeOcrText(text);
    const pad = (n) => String(n).padStart(2, '0');
    const build = (y, mo, d, h, mi) => {
      const year = Number(y);
      const month = Number(mo);
      const day = Number(d);
      if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
      return `${year}年${month}月${day}日 ${pad(h)}:${pad(mi)}`;
    };

    // 标记行：测量时间：2026-12-19 08:30 / 2026年12月19日 08:30
    const labeled = normalized.match(/(?:测量|录入|检测|报告)?时间\s*[:：]?\s*(\d{4})[-年./](\d{1,2})[-月./](\d{1,2})日?\s*(?:[T\s]*)?(?:(\d{1,2})\s*[:：时]\s*(\d{1,2}))?/);
    if (labeled) return build(labeled[1], labeled[2], labeled[3], labeled[4] || 0, labeled[5] || 0);

    // 任意位置的日期（无标记时兜底，需带时分以降低误判）
    const dated = normalized.match(/(\d{4})[-年./](\d{1,2})[-月./](\d{1,2})日?[T\s]+(\d{1,2})\s*[:：时]\s*(\d{1,2})/);
    if (dated) return build(dated[1], dated[2], dated[3], dated[4], dated[5]);
    return null;
  }

  function showFitnessDialog(message) {
    const overlay = document.createElement('div');
    overlay.className = 'fitness-dialog-overlay';
    const dialog = document.createElement('div');
    dialog.className = 'fitness-dialog';
    dialog.setAttribute('role', 'alertdialog');
    dialog.setAttribute('aria-modal', 'true');
    const title = document.createElement('strong');
    title.textContent = '测量时间重复';
    const text = document.createElement('p');
    text.textContent = message || '同一测量时间已存在记录，请修改测量时间后重试。';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button button-small';
    button.textContent = '知道了';

    const close = () => {
      overlay.remove();
      document.removeEventListener('keydown', onKeyDown);
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') close();
    };
    button.addEventListener('click', close);
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) close();
    });
    document.addEventListener('keydown', onKeyDown);

    dialog.append(title, text, button);
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
    button.focus();
  }

  // 暴露给测试与调试使用
  window.FitnessOcr = { parseFitnessText, parseRecordedAt, normalizeOcrText, editDistance, commonChars, findLabelsInLine, METRICS, BODY_TYPES, showFitnessDialog };

  const fitnessForm = document.querySelector('[data-fitness-form]');
  if (fitnessForm) {
    if (fitnessForm.dataset.fitnessDuplicate === 'true') {
      const duplicateMessage = Array.from(document.querySelectorAll('.errors li'))
        .map((item) => item.textContent.trim())
        .find((text) => text.includes('测量时间已存在'));
      showFitnessDialog(duplicateMessage);
    }
    const imageInput = fitnessForm.querySelector('[data-fitness-image]');
    const status = fitnessForm.querySelector('[data-fitness-status]');
    const sourceInput = fitnessForm.querySelector('[data-fitness-source]');
    const csrfInput = fitnessForm.querySelector('[name="csrf"]');
    const ocrEnabled = fitnessForm.dataset.ocrEnabled === 'true';

    // 识别成功后自动回填：测量时间 + 各项指标，返回回填数量与名称
    function applyParsed(found, text) {
      let filled = 0;
      const names = [];
      const timeField = fitnessForm.elements.recordedAt;
      const recordedAt = parseRecordedAt(text);
      if (timeField && recordedAt) {
        timeField.value = recordedAt;
        filled += 1;
        names.push('测量时间');
      }
      for (const metric of METRICS) {
        const field = fitnessForm.elements[metric.key];
        if (!field) continue;
        const value = found[metric.key];
        if (value !== undefined) {
          field.value = String(value);
          filled += 1;
          names.push(metric.label);
        }
      }
      const bodyTypeField = fitnessForm.elements.bodyType;
      if (bodyTypeField && found.bodyType) {
        bodyTypeField.value = found.bodyType;
        filled += 1;
        names.push('体型分析');
      }
      if (sourceInput) sourceInput.value = 'image';
      return { filled, names };
    }

    function expandFitnessGroups() {
      document.querySelectorAll('[data-fitness-collapse]').forEach((group) => {
        group.open = true;
      });
    }

    // 读取图片为 data URL，交给服务端大模型识别
    function readImageAsDataUrl(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('图片读取失败'));
        reader.readAsDataURL(file);
      });
    }

    if (imageInput && status) {
      const maxFiles = Math.max(1, Number(fitnessForm.dataset.ocrMaxFiles || 6));
      const maxBytes = Number(fitnessForm.dataset.ocrMaxBytes || 4 * 1024 * 1024);

      imageInput.addEventListener('change', async () => {
        const files = Array.from(imageInput.files || []);
        if (!files.length) return;
        if (!ocrEnabled) {
          status.textContent = '图片识别未启用（服务端未配置识别密钥），请手工填写。';
          imageInput.value = '';
          return;
        }
        if (files.length > maxFiles) {
          status.textContent = `一次最多识别 ${maxFiles} 张图片，请分批上传。`;
          imageInput.value = '';
          return;
        }
        const invalid = files.find((file) => !file.type.startsWith('image/') || file.size > maxBytes);
        if (invalid) {
          status.textContent = invalid.type.startsWith('image/')
            ? `「${invalid.name || '图片'}」超过 ${Math.floor(maxBytes / 1024 / 1024)}MB，请压缩后重试。`
            : '请选择图片文件。';
          imageInput.value = '';
          return;
        }

        const texts = [];
        const failed = [];
        for (let i = 0; i < files.length; i += 1) {
          const file = files[i];
          status.textContent = `正在识别第 ${i + 1}/${files.length} 张图片…`;
          try {
            const dataUrl = await readImageAsDataUrl(file);
            const form = new URLSearchParams();
            form.append('csrf', csrfInput ? csrfInput.value : '');
            form.append('image', dataUrl);
            const response = await fetch('/fitness/ocr', {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: form.toString(),
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok || !payload.ok) {
              failed.push(file.name || `第 ${i + 1} 张`);
              console.error(payload.error || '识别失败');
              continue;
            }
            texts.push(String(payload.text || ''));
          } catch (error) {
            failed.push(file.name || `第 ${i + 1} 张`);
            console.error(error);
          }
        }

        if (!texts.length) {
          status.textContent = failed.length
            ? `${failed.length}/${files.length} 张图片识别失败，请检查网络后重试或手工填写。`
            : '未识别到图片内容，请手工填写各项指标。';
          return;
        }

        const text = texts.join('\n');
        const found = parseFitnessText(text);
        const { filled, names } = applyParsed(found, text);
        expandFitnessGroups();
        const prefix = failed.length ? `已跳过 ${failed.length} 张识别失败的图片；` : '';
        const missingAgeHint = found.bodyAge === undefined
          ? ' 身体年龄未识别，请手工填写或重新上传身体参数图片。'
          : '';
        status.textContent = filled
          ? `${prefix}已识别 ${texts.length} 张图片，自动回填 ${filled} 项：${names.join('、')}。请核对后保存。${missingAgeHint}`
          : `${prefix}已识别 ${texts.length} 张图片，但未匹配到内容，请手工填写各项指标。${missingAgeHint}`;
      });
    }
  }

  const recordList = document.querySelector('[data-fitness-records]');
  if (recordList && window.location.hash === '#records') recordList.open = true;

  // 指标胶囊优先铺满两行，仍放不下才折叠为 +N；宽度变化后自动重排
  function compactRecordChips() {
    const maxLines = 2;
    const rows = document.querySelectorAll('.fitness-record');
    for (const row of rows) {
      const box = row.querySelector('.fitness-record-chips');
      const more = box && box.querySelector('.fitness-record-more');
      if (!box || !more) continue;

      const chips = Array.prototype.slice.call(box.querySelectorAll('.fitness-record-chip'));
      chips.forEach((chip) => { chip.hidden = false; });
      more.removeAttribute('title');
      if (row.dataset.chipsExpanded === 'true') {
        more.textContent = '收起';
        more.hidden = false;
        more.setAttribute('aria-expanded', 'true');
        continue;
      }
      more.hidden = true;
      more.textContent = '';
      more.setAttribute('aria-expanded', 'false');
      if (!chips.length || !box.clientWidth) continue;

      const gap = parseFloat(getComputedStyle(box).columnGap) || 0;
      const available = box.clientWidth;
      const widths = chips.map((chip) => (chip && chip.getBoundingClientRect ? chip.getBoundingClientRect().width : 0));
      const fitsInLines = (items) => {
        let lines = 1;
        let used = 0;
        for (const width of items) {
          if (width > available) return false;
          const next = used ? used + gap + width : width;
          if (next > available && used) {
            lines += 1;
            used = width;
          } else {
            used = next;
          }
        }
        return lines <= maxLines;
      };

      let visible = chips.length;
      while (visible > 0) {
        const hiddenCount = chips.length - visible;
        if (hiddenCount) {
          more.textContent = `+${hiddenCount}`;
          more.hidden = false;
        } else {
          more.hidden = true;
          more.textContent = '';
        }
        const moreWidth = hiddenCount && more && more.getBoundingClientRect ? more.getBoundingClientRect().width : 0;
        const items = widths.slice(0, visible).concat(hiddenCount ? [moreWidth] : []);
        if (fitsInLines(items)) break;
        visible -= 1;
      }

      const hiddenChips = chips.slice(visible);
      hiddenChips.forEach((chip) => { chip.hidden = true; });
      if (hiddenChips.length) {
        more.textContent = `+${hiddenChips.length}`;
        more.hidden = false;
        more.title = hiddenChips.map((chip) => chip.textContent.trim()).join(' · ');
      } else {
        more.hidden = true;
        more.textContent = '';
      }
      more.setAttribute('aria-expanded', 'false');
    }
  }

  if (recordList) {
    compactRecordChips();
    recordList.addEventListener('click', (event) => {
      const more = event.target.closest('.fitness-record-more');
      if (!more) return;
      const row = more.closest('.fitness-record');
      if (!row) return;
      row.dataset.chipsExpanded = row.dataset.chipsExpanded === 'true' ? 'false' : 'true';
      compactRecordChips();
    });
    recordList.addEventListener('toggle', compactRecordChips);
    let resizeFrame = 0;
    window.addEventListener('resize', () => {
      cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(compactRecordChips);
    });
  }

  function armDeleteConfirm(form, button) {
    form.dataset.confirming = 'true';
    if (button) {
      button.textContent = '确认删除';
      button.classList.add('is-confirming');
    }
    window.clearTimeout(Number(form.dataset.confirmTimer || 0));
    form.dataset.confirmTimer = String(window.setTimeout(() => {
      if (form.dataset.submitting === 'true') return;
      form.dataset.confirming = '';
      if (button) {
        button.textContent = '删除';
        button.classList.remove('is-confirming');
      }
    }, 4000));
  }

  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-delete-record-form] button[type="submit"]');
    if (!button) return;
    const form = button.closest('form');
    if (form.dataset.submitting === 'true') {
      event.preventDefault();
      return;
    }
    if (form.dataset.confirming === 'true') {
      form.dataset.submitting = 'true';
      window.clearTimeout(Number(form.dataset.confirmTimer || 0));
      return;
    }

    event.preventDefault();
    armDeleteConfirm(form, button);
  });

  document.addEventListener('submit', (event) => {
    const form = event.target.closest('[data-delete-record-form]');
    if (!form || form.dataset.confirming === 'true') return;
    event.preventDefault();
    armDeleteConfirm(form, form.querySelector('button[type="submit"]'));
  });

  document.addEventListener('click', (event) => {
    const closeButton = event.target.closest('[data-notice-close]');
    if (!closeButton) return;
    const notice = closeButton.closest('.notice');
    if (notice) notice.remove();
  });

  // AI 健康分析：每条记录独立触发，结果只在弹窗中展示，不写入数据文件
  function openFitnessAnalysisDialog(recordedAt, onReanalyze) {
    const make = (tag, className, text) => {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined && text !== null) node.textContent = String(text);
      return node;
    };
    const pad = (n) => String(n).padStart(2, '0');
    const formatTime = (iso) => {
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return '';
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    };
    const overlay = make('div', 'fitness-analysis-overlay');
    const dialog = make('div', 'fitness-analysis-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');

    const title = make('strong', 'fitness-analysis-title', 'AI 健康分析');
    const meta = make('p', 'fitness-analysis-meta', `记录时间：${recordedAt || '未记录'}`);
    const status = make('div', 'fitness-analysis-status', '正在读取分析结果…');
    const result = make('div', 'fitness-analysis-result');
    result.hidden = true;
    const disclaimer = make('p', 'fitness-analysis-disclaimer', 'AI 生成内容仅供健康管理参考，不构成医疗诊断或治疗建议；如有异常或不适，请以医生判断为准。');
    const actions = make('div', 'fitness-analysis-actions');
    const reanalyze = make('button', 'button button-small button-ghost', '重新分析');
    reanalyze.type = 'button';
    reanalyze.hidden = true;
    const close = make('button', 'button button-small', '关闭');
    close.type = 'button';
    actions.append(reanalyze, close);

    dialog.append(title, meta, status, result, disclaimer, actions);
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    const remove = () => {
      overlay.remove();
      document.removeEventListener('keydown', onKeyDown);
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') remove();
    };
    close.addEventListener('click', remove);
    reanalyze.addEventListener('click', () => {
      if (!reanalyze.disabled) onReanalyze();
    });
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) remove();
    });
    document.addEventListener('keydown', onKeyDown);
    close.focus();

    return {
      setLoading(text) {
        status.textContent = text || '正在读取分析结果…';
        status.hidden = false;
        result.hidden = true;
        reanalyze.hidden = true;
        reanalyze.disabled = true;
      },
      setResult(text, model, cached, createdAt) {
        status.hidden = true;
        result.textContent = text;
        result.hidden = false;
        reanalyze.hidden = false;
        reanalyze.disabled = false;
        const parts = [`记录时间：${recordedAt || '未记录'}`];
        if (cached) parts.push(`缓存结果：${formatTime(createdAt)}`);
        if (model) parts.push(`模型：${model}`);
        meta.textContent = parts.join(' · ');
      },
      setError(message) {
        status.textContent = message || '分析失败，请稍后重试。';
        status.hidden = false;
        result.hidden = true;
        reanalyze.hidden = true;
      },
    };
  }

  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-fitness-analysis]');
    if (!button || button.dataset.loading === 'true') return;
    const csrfInput = document.querySelector('[data-fitness-form] input[name="csrf"]');
    if (!csrfInput) return;

    const recordId = button.dataset.recordId || '';
    const recordedAt = button.dataset.recordedAt || '';
    const originalText = button.textContent;
    let dialog;

    const run = async (force) => {
      if (button.dataset.loading === 'true') return;
      button.dataset.loading = 'true';
      button.disabled = true;
      button.textContent = '分析中…';
      dialog.setLoading(force ? '正在重新分析，请稍候…' : '正在读取分析结果…');
      try {
        const fields = new URLSearchParams({ csrf: csrfInput.value });
        if (force) fields.append('force', '1');
        const response = await fetch(`/fitness/records/${encodeURIComponent(recordId)}/analysis`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: fields.toString(),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.ok) {
          throw new Error(payload.error || `分析失败（HTTP ${response.status}）`);
        }
        dialog.setResult(payload.text, payload.model, payload.cached, payload.createdAt);
      } catch (error) {
        dialog.setError(error.message || '分析失败，请稍后重试。');
      } finally {
        button.dataset.loading = 'false';
        button.disabled = false;
        button.textContent = originalText;
      }
    };

    dialog = openFitnessAnalysisDialog(recordedAt, () => run(true));
    run(false);
  });

  // ============================================================
  // 导出模块：Facade + Builder + RenderStrategy + Destination
  // ============================================================
  function initFitnessExport(source) {
    const makeEl = (tag, className, text) => {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined && text !== null) node.textContent = String(text);
      return node;
    };
    const svgEl = (tag, attrs) => {
      const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
      Object.keys(attrs || {}).forEach((key) => node.setAttribute(key, String(attrs[key])));
      return node;
    };
    const pad = (n) => String(n).padStart(2, '0');
    const formatDate = (iso) => {
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return '';
      return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    };
    const formatShortDate = (iso) => {
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return '';
      return `${date.getMonth() + 1}/${date.getDate()}`;
    };
    const formatMetricValue = (value, metric) => {
      const number = Number(value);
      if (!Number.isFinite(number)) return '';
      const step = String((metric && metric.step) || '1');
      const decimals = step.includes('.') ? step.split('.')[1].length : 0;
      const text = number.toFixed(decimals).replace(/\.0+$/, '').replace(/(\.\d*[1-9])0+$/, '$1');
      return `${text}${(metric && metric.unit) || ''}`;
    };
    const fileStamp = () => {
      const now = new Date();
      return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    };

    const ExportDialog = {
      open(onConfirm) {
        const overlay = makeEl('div', 'fitness-export-overlay');
        const dialog = makeEl('div', 'fitness-export-dialog');
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-modal', 'true');
        const title = makeEl('strong', 'fitness-export-title', '导出健康记录');
        const hint = makeEl('p', 'fitness-export-hint', '选择导出内容和时间范围，然后通过浏览器保存为 PDF。');
        const form = makeEl('form', 'fitness-export-form');

        const scopeLabel = makeEl('label', 'field');
        scopeLabel.appendChild(makeEl('span', '', '导出内容'));
        const scopeSelect = makeEl('select');
        [['all', '指标趋势 + 记录列表'], ['charts', '仅指标趋势'], ['records', '仅记录列表']]
          .forEach(([value, text]) => {
            const option = makeEl('option', '', text);
            option.value = value;
            scopeSelect.appendChild(option);
          });
        scopeLabel.appendChild(scopeSelect);

        const rangeLabel = makeEl('label', 'field');
        rangeLabel.appendChild(makeEl('span', '', '时间范围'));
        const rangeSelect = makeEl('select');
        [['all', '全部记录'], ['30d', '最近 30 天'], ['custom', '自定义']]
          .forEach(([value, text]) => {
            const option = makeEl('option', '', text);
            option.value = value;
            rangeSelect.appendChild(option);
          });
        rangeLabel.appendChild(rangeSelect);

        const customRow = makeEl('div', 'fitness-export-dates');
        customRow.hidden = true;
        const startLabel = makeEl('label', 'field');
        startLabel.appendChild(makeEl('span', '', '开始日期'));
        const startInput = makeEl('input');
        startInput.type = 'date';
        startLabel.appendChild(startInput);
        const endLabel = makeEl('label', 'field');
        endLabel.appendChild(makeEl('span', '', '结束日期'));
        const endInput = makeEl('input');
        endInput.type = 'date';
        endLabel.appendChild(endInput);
        customRow.append(startLabel, endLabel);

        const nameLabel = makeEl('label', 'field');
        nameLabel.appendChild(makeEl('span', '', '文件名'));
        const nameInput = makeEl('input');
        nameInput.type = 'text';
        nameInput.value = `健康记录_${fileStamp()}.pdf`;
        nameLabel.appendChild(nameInput);

        const actions = makeEl('div', 'fitness-export-actions');
        const cancel = makeEl('button', 'button button-small button-ghost', '取消');
        cancel.type = 'button';
        const confirm = makeEl('button', 'button button-small', '导出 PDF');
        confirm.type = 'submit';
        actions.append(cancel, confirm);

        form.append(scopeLabel, rangeLabel, customRow, nameLabel, actions);
        dialog.append(title, hint, form);
        overlay.appendChild(dialog);
        document.body.appendChild(overlay);

        const close = () => {
          overlay.remove();
          document.removeEventListener('keydown', onKeyDown);
        };
        const onKeyDown = (event) => {
          if (event.key === 'Escape') close();
        };
        cancel.addEventListener('click', close);
        overlay.addEventListener('click', (event) => {
          if (event.target === overlay) close();
        });
        document.addEventListener('keydown', onKeyDown);
        rangeSelect.addEventListener('change', () => {
          customRow.hidden = rangeSelect.value !== 'custom';
        });
        form.addEventListener('submit', (event) => {
          event.preventDefault();
          const filename = nameInput.value.trim() || `健康记录_${fileStamp()}.pdf`;
          const options = {
            scope: scopeSelect.value,
            range: rangeSelect.value,
            start: startInput.value,
            end: endInput.value,
            filename: filename.endsWith('.pdf') ? filename : `${filename}.pdf`,
          };
          close();
          onConfirm(options);
        });
        nameInput.focus();
      },
    };

    const ExportSnapshotBuilder = {
      build(options) {
        const now = Date.now();
        let from = -Infinity;
        let to = Infinity;
        let rangeLabel = '全部记录';
        if (options.range === '30d') {
          from = now - 30 * 24 * 60 * 60 * 1000;
          to = now;
          rangeLabel = '最近 30 天';
        } else if (options.range === 'custom') {
          if (options.start) from = new Date(`${options.start}T00:00:00`).getTime();
          if (options.end) to = new Date(`${options.end}T23:59:59`).getTime();
          rangeLabel = `${options.start || '最早'} 至 ${options.end || '最新'}`;
        }
        const records = (source.records || []).filter((record) => {
          const time = new Date(record.recordedAt).getTime();
          return Number.isFinite(time) && time >= from && time <= to;
        });
        const sections = [];
        if (options.scope !== 'records') {
          const groups = (source.categories || []).map((category) => ({
            title: category.label,
            items: (source.metrics || [])
              .filter((metric) => metric.category === category.key && source.series[metric.key])
              .map((metric) => ({ metric, series: source.series[metric.key] })),
          })).filter((group) => group.items.length);
          if (groups.length) {
            const latest = records.length ? records[records.length - 1].bodyType : '';
            sections.push({ type: 'charts', title: '指标趋势', groups, latestBodyType: latest || '未记录' });
          }
        }
        if (options.scope !== 'charts') {
          sections.push({ type: 'records', title: '记录列表', records, metrics: source.metrics || [] });
        }
        return {
          title: '健康记录导出',
          generatedAt: new Date().toISOString(),
          rangeLabel,
          recordCount: records.length,
          sections,
        };
      },
    };

    const EXPORT_DOC_CSS = `
      @page { size: A4; margin: 14mm; }
      * { box-sizing: border-box; }
      html, body { margin: 0; padding: 0; background: #fff; color: #1d2b2f; }
      body { font-family: "PingFang SC", "Microsoft YaHei", system-ui, sans-serif; print-color-adjust: exact; }
      .fitness-export-header { margin-bottom: 18px; padding-bottom: 12px; border-bottom: 1px solid #c9d2d0; }
      .fitness-export-header h1 { margin: 0 0 6px; font-size: 22px; }
      .fitness-export-header p { margin: 0; color: #667578; font-size: 11px; }
      .fitness-export-section { margin-bottom: 20px; }
      .fitness-export-section > h2 { margin: 0 0 10px; font-size: 16px; }
      .fitness-export-intro { display: flex; align-items: baseline; gap: 8px; margin-bottom: 8px; padding: 6px 8px; border-radius: 6px; background: #f2f7f5; font-size: 11px; }
      .fitness-export-intro-label { color: #667578; }
      .fitness-export-group { margin-bottom: 12px; }
      .fitness-export-group.is-bodytype .fitness-export-grid { grid-template-columns: minmax(0, 320px); }
      .fitness-export-group > h3 { margin: 0 0 6px; font-size: 13px; color: #15534f; }
      .fitness-export-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
      .fitness-export-chart { padding: 8px; border: 1px solid #d7dedc; border-radius: 8px; break-inside: avoid; }
      .fitness-export-chart h4 { margin: 0 0 4px; font-size: 12px; }
      .fitness-export-range { margin: 0 0 4px; color: #667578; font-size: 9px; }
      .fitness-export-chart svg { display: block; width: 100%; height: auto; }
      .fitness-export-record { padding: 8px 0; border-bottom: 1px solid #e4e9e7; break-inside: avoid; }
      .fitness-export-record-head { display: flex; justify-content: space-between; gap: 12px; margin-bottom: 6px; font-size: 11px; }
      .fitness-export-record-head span { color: #667578; }
      .fitness-export-chips { display: flex; flex-wrap: wrap; gap: 4px; }
      .fitness-export-chip { padding: 2px 6px; border: 1px solid #d7dedc; border-radius: 999px; font-size: 9px; }
      .fitness-export-footer { margin-top: 18px; padding-top: 8px; border-top: 1px solid #c9d2d0; color: #667578; font-size: 9px; text-align: center; }
    `;

    const BrowserPrintRenderer = {
      renderChart(item) {
        const series = item.series;
        const metric = item.metric;
        const card = makeEl('div', 'fitness-export-chart');
        card.appendChild(makeEl('h4', '', `${metric.label}${metric.unit ? `（${metric.unit}）` : ''}`));
        if (metric.range) card.appendChild(makeEl('p', 'fitness-export-range', `正常参考：${metric.range}`));

        const svg = svgEl('svg', { viewBox: `0 0 ${series.width} ${series.height}`, role: 'img', 'aria-label': `${metric.label}趋势图` });
        const plotHeight = series.plotBottom - series.plotTop;
        const yAt = (value) => series.plotBottom - ((value - series.min) / series.span) * plotHeight;
        if (series.hasNormal && Number.isFinite(metric.normalMin) && Number.isFinite(metric.normalMax)) {
          const top = yAt(metric.normalMax);
          const bottom = yAt(metric.normalMin);
          svg.appendChild(svgEl('rect', { x: series.plotLeft, y: top, width: series.plotRight - series.plotLeft, height: Math.max(0, bottom - top), fill: '#3fae6b', 'fill-opacity': 0.08 }));
          [metric.normalMin, metric.normalMax].forEach((value) => {
            svg.appendChild(svgEl('line', { x1: series.plotLeft, y1: yAt(value), x2: series.plotRight, y2: yAt(value), stroke: '#3fae6b', 'stroke-width': 1.5, 'stroke-dasharray': '6 4' }));
          });
        }
        svg.appendChild(svgEl('line', { x1: series.plotLeft, y1: series.plotBottom, x2: series.plotRight, y2: series.plotBottom, stroke: '#ded8cb' }));
        const points = series.points.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ');
        svg.appendChild(svgEl(series.points.length === 1 ? 'line' : 'polyline', series.points.length === 1
          ? { x1: series.plotLeft, y1: series.points[0].y, x2: series.plotRight, y2: series.points[0].y, stroke: '#00aeec', 'stroke-width': 2 }
          : { points, fill: 'none', stroke: '#00aeec', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
        series.points.forEach((point) => {
          svg.appendChild(svgEl('circle', { cx: point.x.toFixed(1), cy: point.y.toFixed(1), r: 3.2, fill: '#00aeec', stroke: '#fff', 'stroke-width': 1 }));
        });
        [0, 0.5, 1].forEach((ratio) => {
          const value = series.min + series.span * ratio;
          const y = yAt(value);
          svg.appendChild(svgEl('line', { x1: series.plotLeft, y1: y.toFixed(1), x2: series.plotRight, y2: y.toFixed(1), stroke: '#ded8cb', 'stroke-dasharray': '3 4' }));
          const text = svgEl('text', { x: series.plotLeft - 6, y: (y + 3).toFixed(1), 'text-anchor': 'end', 'font-size': 9, fill: '#778284' });
          text.textContent = String(Math.round(value * 10) / 10);
          svg.appendChild(text);
        });
        if (series.points.length) {
          const first = svgEl('text', { x: series.points[0].x.toFixed(1), y: series.height - 5, 'text-anchor': 'middle', 'font-size': 9, fill: '#778284' });
          first.textContent = formatShortDate(series.points[0].at);
          svg.appendChild(first);
          if (series.points.length > 1) {
            const last = svgEl('text', { x: series.points[series.points.length - 1].x.toFixed(1), y: series.height - 5, 'text-anchor': 'middle', 'font-size': 9, fill: '#778284' });
            last.textContent = formatShortDate(series.points[series.points.length - 1].at);
            svg.appendChild(last);
          }
        }
        card.appendChild(svg);
        return card;
      },

      renderRecord(record, metrics) {
        const row = makeEl('article', 'fitness-export-record');
        const head = makeEl('div', 'fitness-export-record-head');
        head.appendChild(makeEl('strong', '', formatDate(record.recordedAt)));
        const meta = [`来源：${record.source === 'image' ? '图片识别' : '手工录入'}`];
        if (record.bodyType) meta.push(`体型：${record.bodyType}`);
        head.appendChild(makeEl('span', '', meta.join(' · ')));
        row.appendChild(head);

        const chips = makeEl('div', 'fitness-export-chips');
        metrics.forEach((metric) => {
          const value = record.metrics && record.metrics[metric.key];
          if (value === undefined || value === null || value === '') return;
          chips.appendChild(makeEl('span', 'fitness-export-chip', `${metric.label} ${formatMetricValue(value, metric)}`));
        });
        if (!chips.childElementCount) chips.appendChild(makeEl('span', 'fitness-export-chip', '无指标数据'));
        row.appendChild(chips);
        return row;
      },

      render(snapshot) {
        const report = makeEl('div', 'fitness-export-report');
        const header = makeEl('header', 'fitness-export-header');
        header.appendChild(makeEl('h1', '', snapshot.title));
        header.appendChild(makeEl('p', '', `导出时间：${formatDate(snapshot.generatedAt)} · 时间范围：${snapshot.rangeLabel} · 记录数：${snapshot.recordCount}`));
        report.appendChild(header);

        snapshot.sections.forEach((section) => {
          const block = makeEl('section', 'fitness-export-section');
          block.appendChild(makeEl('h2', '', section.title));
          if (section.type === 'charts') {
            if (section.latestBodyType) {
              const intro = makeEl('div', 'fitness-export-intro');
              intro.appendChild(makeEl('span', 'fitness-export-intro-label', '最近体型：'));
              intro.appendChild(makeEl('strong', '', section.latestBodyType));
              block.appendChild(intro);
            }
            section.groups.forEach((group) => {
              const groupBlock = makeEl('div', group.title === '体型分析'
                ? 'fitness-export-group is-bodytype'
                : 'fitness-export-group');
              groupBlock.appendChild(makeEl('h3', '', group.title));
              const grid = makeEl('div', 'fitness-export-grid');
              group.items.forEach((item) => grid.appendChild(this.renderChart(item)));
              groupBlock.appendChild(grid);
              block.appendChild(groupBlock);
            });
          } else {
            if (!section.records.length) block.appendChild(makeEl('p', '', '当前时间范围内没有记录。'));
            section.records.forEach((record) => block.appendChild(this.renderRecord(record, section.metrics)));
          }
          report.appendChild(block);
        });

        const footer = makeEl('footer', 'fitness-export-footer', '墨页 · 健康记录导出');
        report.appendChild(footer);

        const frame = makeEl('iframe', 'fitness-export-frame');
        frame.setAttribute('aria-hidden', 'true');
        frame.setAttribute('title', '导出打印视图');
        frame.style.cssText = 'position:fixed;left:-9999px;top:0;width:794px;height:1123px;border:0;visibility:hidden;';
        document.body.appendChild(frame);
        const frameWindow = frame.contentWindow;
        const frameDocument = frameWindow && frameWindow.document;
        if (!frameDocument) {
          frame.remove();
          throw new Error('无法创建独立打印文档');
        }
        frameDocument.open();
        frameDocument.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${snapshot.title}</title><style>${EXPORT_DOC_CSS}</style></head><body>${report.outerHTML}</body></html>`);
        frameDocument.close();
        return { frame, printWindow: frameWindow, cleanup: () => frame.remove() };
      },
    };

    const BrowserSaveDestination = {
      save(filename, target) {
        const printWindow = target.printWindow || window;
        const printDocument = printWindow.document || document;
        const previousTitle = printDocument.title;
        const finish = () => {
          printDocument.title = previousTitle;
          target.cleanup();
          printWindow.removeEventListener('afterprint', finish);
        };
        printDocument.title = filename.replace(/\.pdf$/i, '') || '健康记录导出';
        printWindow.addEventListener('afterprint', finish);
        window.requestAnimationFrame(() => printWindow.print());
        return target;
      },
    };

    const ExportService = {
      exportToPdf(options) {
        const snapshot = ExportSnapshotBuilder.build(options);
        const target = BrowserPrintRenderer.render(snapshot);
        BrowserSaveDestination.save(options.filename, target);
        const result = { snapshot, frame: target.frame, printWindow: target.printWindow };
        window.FitnessExport.lastResult = result;
        return result;
      },
    };

    const exportButton = document.querySelector('[data-fitness-export]');
    if (exportButton) {
      exportButton.addEventListener('click', () => {
        ExportDialog.open((options) => ExportService.exportToPdf(options));
      });
    }

    window.FitnessExport = { ExportDialog, ExportSnapshotBuilder, BrowserPrintRenderer, BrowserSaveDestination, ExportService };
  }

  const exportDataNode = document.querySelector('[data-fitness-export-data]');
  if (exportDataNode) {
    try {
      initFitnessExport(JSON.parse(exportDataNode.textContent || '{}'));
    } catch (error) {
      console.error('导出数据解析失败', error);
    }
  }
})();
