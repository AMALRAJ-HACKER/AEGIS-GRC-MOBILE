import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
import {
  buildEvidencePackCsv,
  buildEvidencePackHtml,
  buildFrameworkEvidencePack,
  type FrameworkEvidencePack,
} from '@/lib/evidencePack';
import { logActivity } from '@/lib/format';
import { fetchControls } from '@/services/api';
import { fetchCheckResultsForOrg, fetchControlsChecksRegistry } from '@/services/checkEngine';

export async function generateFrameworkEvidencePack(params: {
  orgId: string;
  orgName: string;
  frameworkId: string;
}): Promise<FrameworkEvidencePack> {
  const [{ framework, controls }, checksRegistry, checkResults] = await Promise.all([
    fetchControls(params.orgId, params.frameworkId),
    fetchControlsChecksRegistry(),
    fetchCheckResultsForOrg(params.orgId),
  ]);

  return buildFrameworkEvidencePack({
    organizationName: params.orgName,
    framework: {
      id: framework.id,
      name: framework.name,
      version: framework.version,
    },
    controls,
    checksRegistry,
    checkResults,
  });
}

function safeSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'framework';
}

export async function shareFrameworkEvidencePack(params: {
  orgId: string;
  orgName: string;
  frameworkId: string;
  format: 'pdf' | 'csv';
}): Promise<FrameworkEvidencePack> {
  const pack = await generateFrameworkEvidencePack(params);
  const slug = safeSlug(pack.frameworkName);

  if (params.format === 'csv') {
    const csv = buildEvidencePackCsv(pack);
    const uri = `${FileSystem.cacheDirectory}aegis-evidence-pack-${slug}.csv`;
    await FileSystem.writeAsStringAsync(uri, csv, { encoding: FileSystem.EncodingType.UTF8 });
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(uri, {
        mimeType: 'text/csv',
        dialogTitle: `${pack.frameworkName} Evidence Pack (CSV)`,
      });
    }
  } else {
    const html = buildEvidencePackHtml(pack);
    const { uri } = await Print.printToFileAsync({ html });
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(uri, {
        mimeType: 'application/pdf',
        dialogTitle: `${pack.frameworkName} Evidence Pack (PDF)`,
      });
    }
  }

  await logActivity(params.orgId, 'evidence_pack_exported', 'framework', params.frameworkId, {
    framework_name: pack.frameworkName,
    format: params.format,
    total_controls: pack.totalControls,
    automated_controls: pack.automatedControlCount,
    not_checked_automatically: pack.manualOnlyControlCount,
  });

  return pack;
}
