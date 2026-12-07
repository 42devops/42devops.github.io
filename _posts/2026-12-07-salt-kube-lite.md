---
layout: post
title: "salt-kube-lite：写给凌晨三点值班人的裸机 Kubernetes 自动化"
date: 2026-12-07 09:00:00 +0800
categories: kubernetes saltstack devops
comments: true
---

如果你在机房里维护过裸机 Kubernetes，大概都经历过同一种不安。

第一天部署总是顺滑的。一键脚本跑完，终端吐出一排绿色的 Ready，大家在群里发个截图庆祝上线。真正考验人的往往是第两百天的凌晨三点：一张快过期的证书，一台突然失联的 apiserver，或者某个同事两周前顺手改过却忘了记录的内核参数。等你打开屏幕想顺着报错往下查时，发现当初替你省事的黑盒工具，此刻正好把排障的路也一并封死了。

[salt-kube-lite](https://github.com/42devops/salt-kube-lite) 就是从这种不安里长出来的。它的第一次提交落在 2020 年 4 月 23 日，脱胎于 Kelsey Hightower 的 Kubernetes The Hard Way。六年过去，如今它运行在 SaltStack 3008 LTS 与 Kubernetes `v1.32.3` 之上，支撑 Ubuntu 24.04 LTS 和 Rocky Linux 9，覆盖 `amd64` 与 `arm64`。

它从来不想做最炫的部署器。它只关心一件事：<span class="ann ann-blue">把集群从第一天到第一千天的每一条因果链，都摊开在你能一眼看懂的文本文件里</span>。

## 把黑盒拆开，再安静地装回去

很多人读完 Kubernetes The Hard Way 都会有一种豁然开朗的感觉：原来集群并不神秘，不过是证书、etcd、几个 Go 二进制、systemd 单元文件和几条路由规则。可真要落到生产机房，手工敲命令显然不可持续，于是大家又往往退回到层层套娃的巨型封装里。

salt-kube-lite 选了一条克制的中间路线。仓库里只有一份 `versions.yaml` 掌管所有组件版本和双架构 SHA256 校验值，`Makefile` 和 `scripts/download.sh` 直接消费它。从 etcd `v3.5.36`、containerd `v2.2.10`、runc `v1.4.4` 到 CoreDNS `v1.11.3`，没有任何隐藏在某个镜像标签里的惊喜。

所有的组件逻辑都收敛在 `salt/formulas/` 下，一个组件对应一份清晰的状态定义。前不久仓库做过一次彻底的 KISS 瘦身提交，删掉了历史遗留的监控与兼容封装，<span class="ann ann-amber">整体代码量砍掉了 52.7%</span>。做功能时总想往里塞更多开关，但真正让一套基础设施活过六年的，往往是舍得删掉多余抽象的克制。

```text
salt-kube-lite/
├── versions.yaml      # 唯一版本与 amd64/arm64 SHA256 事实源
├── inventory/         # 集群拓扑声明 (3 节点与 6 节点高可用模板)
├── salt/
│   ├── states/orch/   # 8 条 Day-0 / Day-2 编排流水线
│   ├── formulas/      # 单文件组件 Formula (etcd, kube-*, haproxy, containerd)
│   ├── _macros/       # 证书与 kubectl 公共 Jinja 宏
│   └── _modules/      # 自定义 SRE 执行模块 sklite
├── scripts/           # 裸机 SSH CLI、离线打包与清单渲染
└── lab/               # Docker / Podman 多节点 systemd 实验环境
```

## 那些为值班夜准备的防线

评判一套生产自动化是否可靠，不能只看它顺风顺水时跑得多快，要看它在故障逼近时替你挡住了多少次事故。打开 `salt/formulas/` 和 `salt/pillar/`，你会发现里面写满了只有踩过坑才会留下的守卫。

### 不信任默认值的 PKI 与静态加密

在 Salt 侧，仓库默认关闭了 `open_mode` 和 `auto_accept`，杜绝陌生节点悄无声息接入。证书签发使用 Salt 3008 的 `x509_v2`，按 `kube_master`、`kube_node`、`kube_proxy` 三套角色策略收紧权限，4096 位根 CA 签发 365 天 2048 位 RSA 叶子证书，并通过 Mine ACL 把私钥可见范围锁死在控制面角色内。

集群内的 Secret 写入 etcd 时默认开启 `aesgcm` 静态加密，所有控制面与 kubelet 监听端口强制 `VersionTLS12`。更重要的是，加密密钥和证书都不是「配完就忘」的一次性产物，后面都有完整的在线轮换编排兜底。

### 故障时立刻止血的控制面与节点保护

工作节点不直接硬编码某一台 apiserver，也不强依赖外部商业负载均衡器。每台 worker 本地运行一只 HAProxy 2.8 LTS 监听 `127.0.0.1:16443`，开启主动 `option tcp-check`，并配上关键的一行 `on-marked-down shutdown-sessions`。当某台控制面节点骤然挂掉，HAProxy 不会让旧长连接在超时里空等，而是当场切断坏会话，把流量切到健康节点。如果机房本身有外部 VIP，切换 `lb_mode: external` 即可平滑对接。

在单机稳定性上，关键守护进程全部配置 `OOMScoreAdjust=-999` 与 `LimitNOFILE=1048576`，避免业务容器内存暴涨时把底座进程一起拖死。`kubelet` 启用 Webhook 鉴权、`podPidsLimit: 4096`、系统资源预留、软硬驱逐与优雅关机；`etcd` 锁死 8 GiB 配额与自动压缩，只把指标暴露在回环地址 `2381`，并自带每日 `etcd-backup.timer`、自动恢复校验脚本 `etcd-restore-verify.sh` 以及每周错峰碎片整理定时器。

没有一条备份在未经恢复校验之前算得上真正的备份。把恢复演练直接写进定时任务里，是对生产最朴素的敬畏。

## Day-2 才是集群真正开始活着的时候

集群交付的那一刻，故事才刚刚写完序章。几个月后，配置会漂移，内核参数会被临时调试改乱，证书会逼近到期日，机器会需要扩容、升级或体面地退役。

salt-kube-lite 内置了一套自定义 Salt 执行模块 `sklite`，把日常最常问的五个问题收束成直接可读的命令：`sklite.health`、`sklite.certs`、`sklite.drift`、`sklite.enforce` 和 `sklite.summary`，每次 SSH 登录节点，`/etc/motd` 也会把当前健康状态静静呈现在你眼前。

最打动人的设计，是它最近落地的<span class="ann ann-green">三层带护栏持续收敛机制</span>：

1. 第一层，每小时自动自愈无破坏底座配置，覆盖 `sysctl`、`etc-hosts`、`chrony`、`motd` 和 `swap.disable`。只要系统里存在任何 `*_in_progress` 编排锁，这层自愈会自动避让，绝不和正在进行的升级或扩缩容抢方向盘。
2. 第二层，每 4 小时执行一次全量只读配置漂移审计 (`state.highstate test=True`)。只报告差异，不擅自动手重启核心组件。
3. 第三层，需要全量收敛时，由 Master 发起串行编排 `orch.enforce`。每推一台之前先过 etcd 健康门禁，再以 `batch: 1` 逐台落实。

<div class="callout">
  <span class="callout-title">Day-2 常用入口</span>
  <p>从裸机部署、干跑计划、配置漂移检查、证书轮换、aesgcm 密钥在线轮换到集群升级与节点热扩缩容，全部收口在统一前缀下，不需要记忆冗长的 salt-run 参数：</p>
</div>

```bash
# 裸机部署与变更预览
cp inventory/cluster.example.yaml inventory/cluster.yaml
make deploy-plan INVENTORY=inventory/cluster.yaml
make deploy INVENTORY=inventory/cluster.yaml

# 日常巡检与带护栏收敛
make deploy-health INVENTORY=inventory/cluster.yaml
make deploy-certs INVENTORY=inventory/cluster.yaml
make deploy-drift INVENTORY=inventory/cluster.yaml
make deploy-enforce INVENTORY=inventory/cluster.yaml

# 生命周期演练与变更
make deploy-rotate-certs INVENTORY=inventory/cluster.yaml
make deploy-rotate-encryption-key INVENTORY=inventory/cluster.yaml
make deploy-upgrade INVENTORY=inventory/cluster.yaml
make deploy-add-node INVENTORY=inventory/cluster.yaml NODE=worker03
make deploy-remove-node INVENTORY=inventory/cluster.yaml NODE=worker02
```

如果目标机房处于严格断网环境，仓库还自带 `scripts/offline-bundle.sh`，提前把经过 SHA256 校验的二进制与依赖打进离线包，不让内网部署变成一场临时拼凑的苦役。

## 在笔记本里演练一场真正的故障切换

很多基础设施仓库最让人犹豫的地方在于：在把生产服务器交出去之前，你没法先试着把它弄坏一次。

salt-kube-lite 在 `lab/` 里塞进了一套基于 Docker 或 Podman 的多节点 systemd + SSH 实验环境。不需要租云主机，也不用折腾沉重的虚拟机镜像，在自己的开发机上就能拉起完整的 Ubuntu 24.04 或 Rocky Linux 9 集群，而且跑的就是裸机生产同一套 Salt 状态与编排。

```bash
# 交互式 3 节点本地集群
make lab-up && make lab-deploy
make lab-health && make lab-certs && make lab-drift
make lab-ssh NODE=lab-worker01
make lab-down

# 全自动端到端验证套件 (结束后自动清理)
make lab-e2e               # 3 节点部署、冒烟测试、备份与强制证书轮换
LAB_OS=rocky9 make lab-e2e # 切换到 Rocky Linux 9 再跑一遍
make lab-scale             # aesgcm 密钥在线轮换 + 第 4 节点在线扩容与安全下线
make lab-ha-failover       # 4 节点 3 Master 高可用部署 + 打掉主 apiserver 切换演练
```

看着 `make lab-ha-failover` 在几十秒内拉起三控制面集群、主动杀掉主 apiserver、再验证业务请求经由本地 HAProxy 无缝切走，你会突然明白什么叫工程上的笃定。笃定不是祈祷故障别来，而是你昨天下午刚亲手演练过它。

## 留给明天自己的礼物

从 2020 年春天的第一条提交，到今天干净利落的 `v1.1.0` 与三层收敛护栏，salt-kube-lite 走过了整整六年。

这些年里，云原生生态起落过很多显赫的名字，一些工具来了又走，一些框架越叠越厚。而这个仓库始终守着一件很朴素的事：把每一张证书的来历、每一个守护进程的边界、每一次升级和轮换的退路，诚实、克制地写进代码里。

好的基础设施代码应该像一封写给未来值班人的信。当某个深夜告警响起，你不用猜它背后藏了什么魔法，打开仓库，读懂它，处理完，然后安心关上电脑继续睡去。

仓库地址在 [github.com/42devops/salt-kube-lite](https://github.com/42devops/salt-kube-lite)，如果你的手边正好有一台装了 Docker 或 Podman 的机器，不妨敲下 `make lab-e2e`，亲自看它从零长成一座安静运转的集群。
