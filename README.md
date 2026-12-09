# 指向探针（starry-sky-probe）

一次性的测试页，用来实测手机浏览器能拿到怎样的**指向**（手机背面所对的方位和仰角）和位置数据，为《星空》项目的技术选型提供一手数据。

- 页面地址：<https://raylworks.github.io/starry-sky-probe/>
- 纯静态页面，没有后端：所有记录只存在手机浏览器的 IndexedDB 里，测完用“分享文件 / 下载文件”导出 JSON。记录中的经纬度只保留 1 位小数。
- 同时读取三种数据源：`deviceorientationabsolute`、`deviceorientation`、`AbsoluteOrientationSensor`，并用 Device Orientation 规范的旋转矩阵 Rz(α)·Rx(β)·Ry(γ) 换算出手机背面的方位和仰角（见 `geom.js`）。
- 天体真值用 [astronomy-engine](https://github.com/cosinekitty/astronomy)（MIT，`astronomy.js` 是它的浏览器构建 v2.1.19）计算。

用完即弃，不再维护。
