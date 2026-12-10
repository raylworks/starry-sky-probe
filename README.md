# 指向探针（starry-sky-probe）

一次性的测试页，用来实测手机浏览器能拿到怎样的**指向**（手机背面所对的方位和仰角）和位置数据，为《星空》项目的技术选型提供一手数据。

- 页面地址：<https://raylworks.github.io/starry-sky-probe/>
- 纯静态页面，没有后端：所有记录只存在手机浏览器的 IndexedDB 里，测完用“分享文件 / 下载文件”导出 JSON。记录中的经纬度只保留 1 位小数。
- 同时读取三种数据源：`deviceorientationabsolute`、`deviceorientation`、`AbsoluteOrientationSensor`，并用 Device Orientation 规范的旋转矩阵 Rz(α)·Rx(β)·Ry(γ) 换算出手机背面的方位和仰角（见 `geom.js`）。
- 天体真值用 [astronomy-engine](https://github.com/cosinekitty/astronomy)（MIT，`astronomy.js` 是它的浏览器构建 v2.1.19）计算。页面显示的方位差没有修正磁偏角。
- 第二轮（《星空》ticket 09《室外实测指向误差（含 Chrome 138 补测）》）加了：
  - `?plan=outdoor` / `?plan=indoor`：只显示这一轮要做的步骤，按顺序编号；不带参数显示全部步骤。
  - Screen Wake Lock：自检记录 `navigator.wakeLock` 是否存在；每步记录期间默认请求 Wake Lock（结果写进记录的 `wakeLock` 字段），“亮屏对照”一步不请求。
  - “关闭运动传感器后”一步：记录权限状态、新建 `AbsoluteOrientationSensor` 的报错和载入以来的事件计数。

## 认星原型（`identify/`）

《星空》ticket 06《怎样从星图上"认出"那个亮点》的一次性 UI 原型：同一张星图上 4 种识别方式，用 `?variant=A|B|C|D` 或底部黄色切换条切换。

- 页面地址：<https://raylworks.github.io/starry-sky-probe/identify/>
- A 准星：屏幕中心有圆圈，对准哪颗**天体**，底部大字显示它的名字。
- B 点选：星图上不标名字，点一下亮点，旁边弹出名字气泡。
- C 常驻标注：亮于某个星等的**天体**都标名字，挤不下的隐藏；右下角按钮切换标到几等。
- D 组合：只常驻标注最亮的几个，其余靠准星或点选。
- 星表 `identify/stars.js` 由 `identify/build-stars.mjs` 从 HYG v4.1（CC BY-SA 4.0）和 Stellarium 中国星空文化 `index.json`（CC BY-SA 4.0）生成，取名规则同 ticket 08；因此 `stars.js` 也以 CC BY-SA 4.0 发布。行星和月亮位置用 `astronomy.js` 实时计算。
- 只在内存里保存设置，不记录、不上传位置。

用完即弃，不再维护。
