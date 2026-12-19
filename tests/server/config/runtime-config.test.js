const fs = require('fs');
const os = require('os');
const path = require('path');
const YAML = require('yaml');
const { loadRuntimeConfig, resetRuntimeConfigForTests } = require('../../../src/server/config/runtime-config');
const { JOB_FILTER_MAX_VALUES } = require('../../../src/shared/api/v1/job-filters');

function createTempConfigDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'slurm-view-config-'));
}

function writeConfigFile(configDir, fileName, content) {
    fs.mkdirSync(configDir, { recursive: true });
    fs.writeFileSync(path.join(configDir, fileName), content, 'utf8');
}

function createBaseConfigLines(overrides = {}) {
    const cpuSecondaryLayer = overrides.cpuSecondaryLayer ?? true;
    const memorySecondaryLayer = overrides.memorySecondaryLayer ?? true;
    const gpuSecondaryLayer = overrides.gpuSecondaryLayer ?? true;
    const navbarEnabled = overrides.navbarEnabled ?? true;
    const navbarTitle = overrides.navbarTitle ?? 'Slurm View';
    const navbarColor = overrides.navbarColor ?? '#0f766e';
    const myJobsEnabled = overrides.myJobsEnabled;

    const lines = [
        'stats:',
        '  cpuLoad:',
        '    thresholds:',
        '      lowMax: 0.33',
        '      mediumMax: 0.66',
        'ui:',
        '  charts:',
        '    cpu:',
        `      showSecondaryLayer: ${cpuSecondaryLayer}`,
        '    memory:',
        `      showSecondaryLayer: ${memorySecondaryLayer}`,
        '    gpu:',
        `      showSecondaryLayer: ${gpuSecondaryLayer}`,
        '  navbar:',
        `    enabled: ${navbarEnabled}`,
        `    title: ${navbarTitle}`,
        `    color: "${navbarColor}"`
    ];

    if (myJobsEnabled !== undefined) {
        lines.push(
            '  filters:',
            '    myJobs:',
            `      enabled: ${myJobsEnabled}`
        );
    }

    return lines;
}

describe('runtime config loader', () => {
    let tempConfigDir;

    afterEach(() => {
        jest.restoreAllMocks();
        resetRuntimeConfigForTests();

        if (tempConfigDir && fs.existsSync(tempConfigDir)) {
            fs.rmSync(tempConfigDir, { recursive: true, force: true });
        }

        tempConfigDir = null;
    });

    test('loads a valid single YAML config file', () => {
        tempConfigDir = createTempConfigDir();

        writeConfigFile(tempConfigDir, 'default.yaml', createBaseConfigLines().join('\n'));

        const config = loadRuntimeConfig(tempConfigDir);

        expect(config).toEqual({
            stats: {
                cpuLoad: {
                    thresholds: {
                        lowMax: 0.33,
                        mediumMax: 0.66
                    }
                }
            },
            ui: {
                charts: {
                    cpu: {
                        showSecondaryLayer: true
                    },
                    memory: {
                        showSecondaryLayer: true
                    },
                    gpu: {
                        showSecondaryLayer: true
                    }
                },
                navbar: {
                    enabled: true,
                    title: 'Slurm View',
                    color: '#0f766e'
                },
                filters: {
                    myJobs: {
                        enabled: true
                    },
                    presets: []
                }
            }
        });
    });

    test('enables My Jobs by default when existing config omits the filter settings', () => {
        tempConfigDir = createTempConfigDir();

        writeConfigFile(tempConfigDir, 'default.yaml', createBaseConfigLines().join('\n'));

        const config = loadRuntimeConfig(tempConfigDir);

        expect(config.ui.filters.myJobs.enabled).toBe(true);
        expect(config.ui.filters.presets).toEqual([]);
    });

    test('loads scalar and array-valued presets in order and independently of My Jobs', () => {
        tempConfigDir = createTempConfigDir();
        const presets = [
            { id: 'pending', label: 'Pending jobs', filters: { state: 'PENDING', stateReason: ' Resources* ' } },
            { id: 'gpu', label: 'GPU jobs', filters: { partition: ['gpu', 'gpu-large', 'GPU'], state: ['RUNNING', 'PENDING'] } }
        ];
        writeConfigFile(tempConfigDir, 'default.yaml', [
            ...createBaseConfigLines(),
            YAML.stringify({ filters: { myJobs: { enabled: false }, presets } }).replace(/^(.+)/gm, '  $1')
        ].join('\n'));

        expect(loadRuntimeConfig(tempConfigDir).ui.filters).toEqual({
            myJobs: { enabled: false },
            presets: [
                { ...presets[0], filters: { state: ['PENDING'], stateReason: ['Resources*'] } },
                { ...presets[1], filters: { partition: ['gpu', 'gpu-large'], state: ['RUNNING', 'PENDING'] } }
            ]
        });
    });

    test.each([
        { id: '', label: 'GPU', filters: { partition: 'gpu' } },
        { id: 'gpu jobs', label: 'GPU', filters: { partition: 'gpu' } },
        { id: 'x'.repeat(65), label: 'GPU', filters: { partition: 'gpu' } },
        { id: 'gpu', label: '  ', filters: { partition: 'gpu' } },
        { id: 'gpu', label: 'x'.repeat(81), filters: { partition: 'gpu' } },
        { id: 'gpu', label: 'GPU' },
        { id: 'gpu', label: 'GPU', filters: {}, extra: true },
        ...[
            {}, { id: 101 }, { id: 'a'.repeat(65) }, { name: 'a'.repeat(201) },
            { stateReason: 'a'.repeat(129) }, { user: 'a'.repeat(65) }, { account: 'a'.repeat(65) },
            { partition: 'a'.repeat(65) }, { partition: 'gpu|compute' }, { state: 'RUNNING*' },
            { user: '  ' }, { partition: '' }, { account: [] }, { name: { match: 'train' } },
            { user: ['alice', '  '] }, { state: ['PENDING', 'bogus'] }, { id: ['101', 102] },
            { name: ['train', 'a'.repeat(201)] }, { partition: [['gpu']] },
            { account: Array.from({ length: JOB_FILTER_MAX_VALUES + 1 }, (_, index) => `lab${index}`) },
            { partition: 'gpu', page: 1 }, { partition: 'gpu', pageSize: 20 },
            { user: 'alice', myJobs: true }, { userExact: 'alice' }, [{ user: 'alice' }]
        ].map((filters) => ({ id: 'preset', label: 'Example', filters }))
    ].map((preset) => [preset]))('rejects invalid preset %j', (preset) => {
        tempConfigDir = createTempConfigDir();
        writeConfigFile(tempConfigDir, 'preset.yaml', YAML.stringify({ ui: { filters: { presets: [preset] } } }));
        expect(() => loadRuntimeConfig(tempConfigDir)).toThrow(/ui.filters.presets.0/);
    });

    test.each([
        [{ id: 'gpu', label: 'Other', filters: { user: 'alice' } }, /duplicate preset ID/],
        [{ id: 'other', label: '  gpu   jobs  ', filters: { user: 'alice' } }, /duplicate preset label/]
    ])('rejects duplicate preset definitions %j', (preset, error) => {
        tempConfigDir = createTempConfigDir();
        const presets = [{ id: 'gpu', label: 'GPU Jobs', filters: { partition: 'gpu' } }, preset];
        writeConfigFile(tempConfigDir, 'preset.yaml', YAML.stringify({ ui: { filters: { presets } } }));
        expect(() => loadRuntimeConfig(tempConfigDir)).toThrow(error);
    });

    test.each([
        [],
        [{ id: 'gpu', label: 'User preset', filters: { user: ['alice'] } }]
    ].map((presets) => [presets]))('uses the entire user preset list %j', (presets) => {
        tempConfigDir = createTempConfigDir();
        const systemConfigDir = path.join(tempConfigDir, 'system');
        const userConfigDir = path.join(tempConfigDir, 'user');
        const systemPresets = [
            { id: 'gpu', label: 'Site GPU', filters: { partition: ['gpu'] } },
            { id: 'compute', label: 'Site Compute', filters: { partition: ['compute'] } }
        ];
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        writeConfigFile(systemConfigDir, 'default.yaml', createBaseConfigLines().join('\n'));
        writeConfigFile(systemConfigDir, 'presets.yaml', YAML.stringify({ ui: { filters: { presets: systemPresets } } }));
        writeConfigFile(userConfigDir, 'presets.yaml', YAML.stringify({ ui: { filters: { presets } } }));

        expect(loadRuntimeConfig({ systemConfigDir, userConfigDir }).ui.filters.presets).toEqual(presets);
        expect(loadRuntimeConfig({ systemConfigDir, userConfigDir: null }).ui.filters.presets).toEqual(systemPresets);
    });

    test('allows My Jobs to be explicitly disabled', () => {
        tempConfigDir = createTempConfigDir();

        writeConfigFile(tempConfigDir, 'default.yaml', createBaseConfigLines({
            myJobsEnabled: false
        }).join('\n'));

        const config = loadRuntimeConfig(tempConfigDir);

        expect(config.ui.filters.myJobs.enabled).toBe(false);
    });

    test('user config can disable My Jobs while the system default enables it', () => {
        tempConfigDir = createTempConfigDir();
        const systemConfigDir = path.join(tempConfigDir, 'system');
        const userConfigDir = path.join(tempConfigDir, 'user');
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

        writeConfigFile(systemConfigDir, 'default.yaml', createBaseConfigLines({
            myJobsEnabled: true
        }).join('\n'));
        writeConfigFile(userConfigDir, 'override.yaml', [
            'ui:',
            '  filters:',
            '    myJobs:',
            '      enabled: false'
        ].join('\n'));

        const config = loadRuntimeConfig({ systemConfigDir, userConfigDir });

        expect(config.ui.filters.myJobs.enabled).toBe(false);
        expect(warnSpy).toHaveBeenCalledWith(
            expect.stringContaining("Conflicting duplicate key 'ui.filters.myJobs.enabled'")
        );
        warnSpy.mockRestore();
    });

    test('applies My Jobs defaults after merging partial filter settings', () => {
        tempConfigDir = createTempConfigDir();

        writeConfigFile(tempConfigDir, 'default.yaml', createBaseConfigLines().join('\n'));
        writeConfigFile(tempConfigDir, 'extra.yaml', [
            'ui:',
            '  filters: {}'
        ].join('\n'));

        const config = loadRuntimeConfig(tempConfigDir);

        expect(config.ui.filters.myJobs.enabled).toBe(true);
    });

    test('allows same value definitions across multiple files and warns about duplicates', () => {
        tempConfigDir = createTempConfigDir();
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

        writeConfigFile(tempConfigDir, 'default.yaml', createBaseConfigLines().join('\n'));

        writeConfigFile(tempConfigDir, 'extra.yaml', [
            'stats:',
            '  cpuLoad:',
            '    thresholds:',
            '      lowMax: 0.33'
        ].join('\n'));

        const config = loadRuntimeConfig(tempConfigDir);

        expect(config.stats.cpuLoad.thresholds.lowMax).toBe(0.33);
        expect(config.stats.cpuLoad.thresholds.mediumMax).toBe(0.66);
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("Duplicate key 'stats.cpuLoad.thresholds.lowMax'"));
        warnSpy.mockRestore();
    });

    test('uses the first occurrence when the same option differs across files and warns', () => {
        tempConfigDir = createTempConfigDir();
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

        writeConfigFile(tempConfigDir, '00-first.yaml', createBaseConfigLines({
            cpuSecondaryLayer: false
        }).join('\n'));

        writeConfigFile(tempConfigDir, '10-second.yaml', [
            'ui:',
            '  charts:',
            '    cpu:',
            '      showSecondaryLayer: true'
        ].join('\n'));

        const config = loadRuntimeConfig(tempConfigDir);

        expect(config.ui.charts.cpu.showSecondaryLayer).toBe(false);
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("Conflicting duplicate key 'ui.charts.cpu.showSecondaryLayer'"));
    });

    test('applies user config before system config so user values override lower-priority defaults', () => {
        tempConfigDir = createTempConfigDir();
        const systemConfigDir = path.join(tempConfigDir, 'system');
        const userConfigDir = path.join(tempConfigDir, 'user');
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

        writeConfigFile(systemConfigDir, 'default.yaml', createBaseConfigLines().join('\n'));
        writeConfigFile(userConfigDir, 'override.yaml', [
            'ui:',
            '  navbar:',
            '    enabled: false',
            '    title: Custom Slurm View',
            '    color: "#1d4ed8"'
        ].join('\n'));

        const config = loadRuntimeConfig({ systemConfigDir, userConfigDir });

        expect(config.ui.navbar.enabled).toBe(false);
        expect(config.ui.navbar.title).toBe('Custom Slurm View');
        expect(config.ui.navbar.color).toBe('#1d4ed8');
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("Conflicting duplicate key 'ui.navbar.enabled'"));
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("Conflicting duplicate key 'ui.navbar.title'"));
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("Conflicting duplicate key 'ui.navbar.color'"));
    });

    test('explicit userConfigDir null disables the default user config lookup', () => {
        tempConfigDir = createTempConfigDir();
        const fakeHome = path.join(tempConfigDir, 'fake-home');
        const systemConfigDir = path.join(tempConfigDir, 'system');
        const defaultUserConfigDir = path.join(fakeHome, '.local', 'slurm-view', 'config.d');
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

        writeConfigFile(systemConfigDir, 'default.yaml', createBaseConfigLines().join('\n'));
        writeConfigFile(defaultUserConfigDir, 'override.yaml', [
            'ui:',
            '  navbar:',
            '    enabled: false',
            '    title: Custom Slurm View',
            '    color: "#1d4ed8"'
        ].join('\n'));

        // Point the module's own default user config path at the fake home so
        // the test fails if explicit null falls back to the default lookup.
        const actualOs = jest.requireActual('os');
        const osMockFactory = () => Object.assign({}, actualOs, { homedir: () => fakeHome });
        jest.resetModules();
        jest.doMock('os', osMockFactory);
        jest.doMock('node:os', osMockFactory);
        try {
            const isolated = require('../../../src/server/config/runtime-config');
            const config = isolated.loadRuntimeConfig({ systemConfigDir, userConfigDir: null });

            expect(config.ui.navbar.enabled).toBe(true);
            expect(config.ui.navbar.title).toBe('Slurm View');
            expect(config.ui.navbar.color).toBe('#0f766e');
            expect(warnSpy).not.toHaveBeenCalled();
        } finally {
            jest.dontMock('os');
            jest.dontMock('node:os');
            jest.resetModules();
        }
    });

    test('fails when config violates schema constraints', () => {
        tempConfigDir = createTempConfigDir();

        writeConfigFile(tempConfigDir, 'default.yaml', [
            'stats:',
            '  cpuLoad:',
            '    thresholds:',
            '      lowMax: 0.8',
            '      mediumMax: 0.6',
            'ui:',
            '  charts:',
            '    cpu:',
            '      showSecondaryLayer: true',
            '    memory:',
            '      showSecondaryLayer: true',
            '    gpu:',
            '      showSecondaryLayer: true',
            '  navbar:',
            '    enabled: true',
            '    title: Slurm View',
            '    color: "#0f766e"'
        ].join('\n'));

        expect(() => loadRuntimeConfig(tempConfigDir)).toThrow(/lowMax must be smaller/);
    });

    test('fails when YAML is invalid', () => {
        tempConfigDir = createTempConfigDir();

        writeConfigFile(tempConfigDir, 'broken.yaml', 'stats: [unclosed');

        expect(() => loadRuntimeConfig(tempConfigDir)).toThrow(/Invalid YAML in broken.yaml/);
    });

    test('fails when the root YAML structure is not an object', () => {
        tempConfigDir = createTempConfigDir();

        writeConfigFile(tempConfigDir, 'broken.yaml', '- just\n- a\n- list\n');

        expect(() => loadRuntimeConfig(tempConfigDir)).toThrow(/Invalid root structure in broken.yaml/);
    });

    test('fails when a config file contains unknown keys', () => {
        tempConfigDir = createTempConfigDir();

        writeConfigFile(tempConfigDir, 'default.yaml', [
            ...createBaseConfigLines(),
            'unexpectedOption: true'
        ].join('\n'));

        expect(() => loadRuntimeConfig(tempConfigDir)).toThrow(/Configuration validation failed for default.yaml: root: Unrecognized key/);
    });

    test('fails when navbar color is not a valid hex string', () => {
        tempConfigDir = createTempConfigDir();

        writeConfigFile(tempConfigDir, 'default.yaml', createBaseConfigLines({
            navbarColor: 'teal'
        }).join('\n'));

        expect(() => loadRuntimeConfig(tempConfigDir)).toThrow(/ui.navbar.color: must be a valid hex color/);
    });

    test('fails when My Jobs enabled is not a boolean', () => {
        tempConfigDir = createTempConfigDir();

        writeConfigFile(tempConfigDir, 'default.yaml', [
            ...createBaseConfigLines(),
            '  filters:',
            '    myJobs:',
            '      enabled: "yes"'
        ].join('\n'));

        expect(() => loadRuntimeConfig(tempConfigDir)).toThrow(/ui.filters.myJobs.enabled/);
    });

    test('fails when required values are missing from the final merged config', () => {
        tempConfigDir = createTempConfigDir();

        writeConfigFile(tempConfigDir, 'partial.yaml', [
            'stats:',
            '  cpuLoad:',
            '    thresholds:',
            '      lowMax: 0.33'
        ].join('\n'));

        expect(() => loadRuntimeConfig(tempConfigDir)).toThrow(/Final configuration validation failed/);
    });

    test('fails when the required system config directory is missing', () => {
        tempConfigDir = createTempConfigDir();

        expect(() => loadRuntimeConfig(path.join(tempConfigDir, 'missing'))).toThrow(/Configuration directory not found/);
    });

    test('fails when the system config directory has no YAML files', () => {
        tempConfigDir = createTempConfigDir();

        writeConfigFile(tempConfigDir, 'README.txt', 'not yaml');

        expect(() => loadRuntimeConfig(tempConfigDir)).toThrow(/No YAML configuration files found/);
    });
});
