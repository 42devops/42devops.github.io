---
layout: post
title: "用 salt-kube-lite 维护裸机 Kubernetes 集群"
date: 2026-12-07 09:00:00 +0800
categories: kubernetes saltstack devops
comments: true
---

在机房维护裸机 Kubernetes，首次安装通常只要几十分钟。真正的麻烦出现在几个月后的凌晨三点。证书临近过期，或者某台 kube-apiserver 突然宕机时，值班人必须直接登录机器排查。如果部署工具把配置、密钥和启动参数藏在多层封装里，排障就会卡在定位文件这一步。

[salt-kube-lite](https://github.com/42devops/salt-kube-lite) 就是为了解决这个问题写的。它的第一次提交在 2020 年 4 月 23 日，结构参考了 Kelsey Hightower 的 Kubernetes The Hard Way。目前 salt-kube-lite 使用 SaltStack 3008 LTS 部署和维护 Kubernetes `v1.32.3`。它支持 Ubuntu 24.04 LTS 和 Rocky Linux 9，提供 `amd64` 和 `arm64` 两种架构的二进制校验。

salt-kube-lite 把<span class="ann ann-blue">组件配置和日常运维编排直接写在明文状态文件里</span>，排障时顺着目录就能查到每一台节点的实际参数。

## 单一版本源和扁平的目录结构

Kubernetes The Hard Way 演示了手工安装集群所需的全部步骤，包括证书签发、etcd 集群、控制面二进制、systemd 单元文件和节点路由。把这些步骤搬到生产机房时，手工执行难以复现，因此需要配置管理工具接管。

salt-kube-lite 用仓库根目录的 `versions.yaml` 记录所有组件的版本号和双架构 SHA256 校验值。`Makefile` 和 `scripts/download.sh` 直接读取这份文件，下载并校验 etcd `v3.5.36`、containerd `v2.2.10`、runc `v1.4.4`、crictl `v1.32.0`、CNI 插件 `v1.6.2` 和 CoreDNS `v1.11.3`。

所有组件的状态定义都放在 `salt/formulas/` 下，每个组件对应一个目录。近期的一次重构删掉了不再使用的监控和旧版兼容代码，<span class="ann ann-amber">整体代码量减少了 52.7%</span>。

```text
salt-kube-lite/
├── versions.yaml      # 组件版本与 amd64、arm64 SHA256 校验值
├── inventory/         # 3 节点和 6 节点高可用集群清单模板
├── salt/
│   ├── states/orch/   # 8 条部署与运维编排状态
│   ├── formulas/      # 单组件状态目录，包含 etcd、kube-*、haproxy、containerd
│   ├── _macros/       # 证书与 kubectl 公共 Jinja 宏
│   └── _modules/      # 自定义 Salt 执行模块 sklite
├── scripts/           # 裸机 SSH 部署脚本、下载器、离线打包与清单渲染
└── lab/               # Docker 和 Podman 多节点 systemd 实验环境
```

## 面向生产故障的默认配置

### PKI 权限隔离和静态加密

salt-kube-lite 在 Salt Master 上默认关闭 `open_mode` 和 `auto_accept`，拒绝未审批的节点自动加入。证书签发基于 Salt 3008 的 `x509_v2` 模块，按 `kube_master`、`kube_node` 和 `kube_proxy` 三套角色策略限制签发范围。4096 位根 CA 签发有效期为 365 天的 2048 位 RSA 叶子证书。Mine ACL 将私钥的读取权限限定在 `roles:kube-master` 节点上。

Kubernetes Secret 写入 etcd 时默认启用 `aesgcm` 静态加密。所有控制面和 kubelet 监听端口强制要求 `VersionTLS12`。加密密钥和叶子证书都带有在线轮换编排，更新时不需要停止集群服务。

### 控制面高可用和单机资源保护

工作节点不直接连接单个 kube-apiserver，也不依赖外部负载均衡器。每台工作节点本地运行 HAProxy 2.8 LTS，监听 `127.0.0.1:16443`。配置中启用了主动健康检查 `option tcp-check` 和 `on-marked-down shutdown-sessions`。当某台控制面节点宕机时，HAProxy 会立即断开指向该节点的旧连接，把请求切到健康节点。如果机房已有外部 VIP，把配置中的 `lb_mode` 改为 `external` 即可对接。

关键守护进程的 systemd 单元均设置了 `OOMScoreAdjust=-999` 和 `LimitNOFILE=1048576`，防止业务容器耗尽内存时触发内核杀死核心进程。`kubelet` 启用 Webhook 鉴权，将单 Pod 进程数限制为 `podPidsLimit: 4096`，并配置系统资源预留、驱逐阈值和优雅关机。

`etcd` 设置了 8 GiB 存储配额和自动压缩，指标端口仅绑定回环地址 `2381`。salt-kube-lite 同时部署了每日快照定时器 `etcd-backup.timer`、自动恢复验证脚本 `etcd-restore-verify.sh` 和每周错峰碎片整理定时器 `etcd-defrag.timer`。备份快照每天生成后都会自动做恢复校验，确认快照文件可用。

## 持续状态收敛和日常运维

集群运行一段时间后，人工调试会改乱内核参数，证书会接近过期，节点也需要升级或下线。

salt-kube-lite 提供了一个自定义 Salt 执行模块 `sklite`。运维人员可以直接调用 `sklite.health`、`sklite.certs`、`sklite.drift`、`sklite.enforce` 和 `sklite.summary` 检查节点状态。每次 SSH 登录节点时，`/etc/motd` 会打印当前节点的健康摘要。

salt-kube-lite 在节点上启用了<span class="ann ann-green">三层带锁的持续状态收敛机制</span>：

1. 第一层每小时运行一次，自动修复 `sysctl`、`etc-hosts`、`chrony`、`motd` 和 `swap.disable` 等非破坏性配置。只要集群中存在任何 `*_in_progress` 编排锁，这一层会自动跳过，避免干扰正在执行的升级或扩缩容。
2. 第二层每 4 小时运行一次只读的 `state.highstate test=True`。这一层只输出配置漂移报告，不修改文件，也不重启服务。
3. 第三层是 Master 发起的串行编排 `orch.enforce`。编排在变更每台节点前先检查 etcd 健康状态，确认正常后按 `batch: 1` 逐台应用完整状态。

<div class="callout">
  <span class="callout-title">日常运维命令</span>
  <p>裸机部署、干跑预览、漂移检查、证书轮换、aesgcm 密钥轮换、版本升级和节点增删都封装在 Makefile 的 deploy 前缀目标下，使用时不需要记忆底层的 salt-run 参数。</p>
</div>

```bash
# 裸机部署和变更预览
cp inventory/cluster.example.yaml inventory/cluster.yaml
make deploy-plan INVENTORY=inventory/cluster.yaml
make deploy INVENTORY=inventory/cluster.yaml

# 巡检和串行收敛
make deploy-health INVENTORY=inventory/cluster.yaml
make deploy-certs INVENTORY=inventory/cluster.yaml
make deploy-drift INVENTORY=inventory/cluster.yaml
make deploy-enforce INVENTORY=inventory/cluster.yaml

# 轮换、升级和节点增删
make deploy-rotate-certs INVENTORY=inventory/cluster.yaml
make deploy-rotate-encryption-key INVENTORY=inventory/cluster.yaml
make deploy-upgrade INVENTORY=inventory/cluster.yaml
make deploy-add-node INVENTORY=inventory/cluster.yaml NODE=worker03
make deploy-remove-node INVENTORY=inventory/cluster.yaml NODE=worker02
```

针对无公网访问的机房，salt-kube-lite 提供了 `scripts/offline-bundle.sh`。脚本会提前打包经过 SHA256 校验的二进制文件和依赖，供离线环境直接安装。

## 在本地用容器验证故障切换

在把配置应用到裸机之前，salt-kube-lite 的 `lab/` 目录提供了一套基于 Docker 或 Podman 的多节点 systemd 和 SSH 实验环境。开发者可以直接在本地笔记本上拉起 Ubuntu 24.04 或 Rocky Linux 9 集群，运行与裸机生产完全一致的 Salt 状态和编排。

```bash
# 启动交互式 3 节点本地集群
make lab-up && make lab-deploy
make lab-health && make lab-certs && make lab-drift
make lab-ssh NODE=lab-worker01
make lab-down

# 运行自动端到端测试套件，结束后自动清理环境
make lab-e2e               # 3 节点部署、冒烟测试、etcd 备份和强制证书轮换
LAB_OS=rocky9 make lab-e2e # 在 Rocky Linux 9 上运行相同测试
make lab-scale             # aesgcm 密钥在线轮换、第 4 节点在线扩容和安全下线
make lab-ha-failover       # 4 节点 3 Master 高可用部署和主 apiserver 故障切换演练
```

执行 `make lab-ha-failover` 会自动拉起三控制面集群，主动停止主 kube-apiserver，再验证请求是否通过工作节点本地 HAProxy 切换到其余健康节点。在生产环境执行证书轮换、密钥轮换或节点扩缩容之前，可以先在本地跑通对应的测试目标。

## 开始试用

salt-kube-lite 的源码和完整中英文部署文档托管在 [github.com/42devops/salt-kube-lite](https://github.com/42devops/salt-kube-lite)。最新版本为 `v1.1.0`，已在 GitHub Actions CI 中通过 Ubuntu 24.04 和 Rocky Linux 9 的端到端测试。

如果你的本机安装了 Docker 或 Podman，克隆仓库后运行 `make lab-e2e` 即可完整走一遍 3 节点集群的部署、健康检查、etcd 备份和证书轮换流程。如果要用于物理机集群，从 `inventory/cluster.example.yaml` 复制一份清单，先执行 `make deploy-plan` 预览变更再部署。
