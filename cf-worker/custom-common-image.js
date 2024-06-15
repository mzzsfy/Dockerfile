//从 https://github.com/adysec/cf-mirror 修改

const custom = {
    //路径:[镜像地址,替换路径]
    'ubuntu/security': ['http://security.ubuntu.com', 'ubuntu'],
    'ubuntu': ['http://archive.ubuntu.com', 'ubuntu'],
    'centos': ['http://vault.centos.org', ''],
    'epel': ['http://mirrors.kernel.org', 'fedora-epel'],
    'deepin': ['https://community-packages.deepin.com', 'deepin'],
    'kali': ['http://http.kali.org', 'kali'],
    'debian-debug': ['https://community-packages.deepin.com', 'debian-debug'],
    'debian-ports': ['https://community-packages.deepin.com', 'debian-ports'],
    'debian-security-debug': ['https://community-packages.deepin.com', 'debian-security-debug'],
    'debian-security': ['https://community-packages.deepin.com', 'debian-security'],
    'debian': ['http://ftp.debian.org', 'debian'],
    'manjaro': ['http://ftp.tsukuba.wide.ad.jp', 'manjaro'],
    'gnu': ['https://lists.gnu.org', 'archive/html'],
    'openwrt': ['https://archive.openwrt.org', ''],
    'KaOS': ['https://ca.kaosx.cf', ''],
    'arch4edu': ['https://arch4edu.org', ''],
    'archlinuxcn': ['https://repo.archlinuxcn.org', ''],
    'bioarchlinux': ['https://repo.bioarchlinux.org', ''],
    'archlinuxarm': ['http://dk.mirror.archlinuxarm.org', ''],
    'archlinux': ['https://mirror.pkgbuild.com', ''],
    'fedora': ['https://ap.edge.kernel.org', 'fedora'],
    'openbsd': ['https://cdn.openbsd.org', 'pub/OpenBSD'],
    'opensuse': ['http://download.opensuse.org', ''],
    'freebsd': ['https://download.freebsd.org', ''],
    'pypi': ['https://pypi.org', ''],
    'rust': ['https://static.rust-lang.org', ''],
    'docker-ce': ['https://download.docker.com', ''],
}

function allPaths() {
    let paths = []
    for (const [path, [mirror, replace]] of Object.entries(custom)) {
        paths.push([path, mirror, replace])
    }
    return paths
}

function indexHtml(requestUrl) {
    let hostname = "https://" + requestUrl.hostname;
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <title>聚合镜像源</title>
</head>
<body>
这是一个聚合镜像站，包含以下路径：
<pre>
${allPaths().map(([path, mirror, replace]) => "路径: /" + path + " 对应目标地址: " + mirror).join('\n')}
</pre>
<pre>

使用例子：

ubuntu22.04:
修改/etc/apt/sources.list为
deb ${hostname}/ubuntu jammy main restricted
deb ${hostname}/ubuntu jammy-updates main restricted
deb ${hostname}/ubuntu jammy-security main restricted

debian11:
修改/etc/apt/sources.list为
deb ${hostname}/debian/ bullseye main non-free contrib
deb-src ${hostname}/debian/ bullseye main non-free contrib
deb ${hostname}/debian-security/ bullseye-security main
deb-src ${hostname}/debian-security/ bullseye-security main
deb ${hostname}/debian/ bullseye-updates main non-free contrib
deb-src ${hostname}/debian/ bullseye-updates main non-free contrib
deb ${hostname}/debian/ bullseye-backports main non-free contrib
deb-src ${hostname}/debian/ bullseye-backports main non-free contrib

python pypi:
执行命令: pip config --global set global.index-url ${hostname}/pypi

</pre>
</body>
</html>
`
}

// 只转发内容协商需要的头：cookie/authorization 不能带给第三方明文上游
const FORWARD_HEADERS = ['accept', 'accept-encoding', 'accept-language', 'if-modified-since', 'if-none-match', 'range', 'user-agent']

function forwardedHeaders(headers) {
    const result = new Headers()
    for (const name of FORWARD_HEADERS) {
        const value = headers.get(name)
        if (value !== null) result.set(name, value)
    }
    return result
}

export default {
    async fetch(request, env, ctx) {
        const url = new URL(request.url)

        // 处理根目录请求
        if (url.pathname === '/') {
            //返回更多说明
            return new Response(indexHtml(url), {status: 200, headers: {'Content-Type': 'text/html; charset=utf-8'}})
        }
        let path1 = url.pathname.substring(1)
        // 更长的前缀先匹配，往表里追加更具体的键不会静默错配
        const entries = Object.entries(custom).sort((left, right) => right[0].length - left[0].length)
        for (const [path, [mirror, replace]] of entries) {
            // 按路径段匹配：/ubuntux 不能命中 /ubuntu
            if (path1 !== path && !path1.startsWith(path + '/')) continue
            const rest = path1.slice(path.length)
            const target = mirror + (replace ? '/' + replace : '') + rest + url.search
            try {
                return await fetch(target, {
                    headers: forwardedHeaders(request.headers),
                    method: request.method,
                    body: request.body,
                    redirect: 'follow'
                })
            } catch (error) {
                console.error('upstream fetch failed', target, String(error))
                return new Response('Bad Gateway', {status: 502})
            }
        }
        // 其他情况返回 404 Not Found
        return new Response('Not Found', {status: 404})
    }
}
