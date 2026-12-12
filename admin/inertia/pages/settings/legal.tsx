import { Head } from '@inertiajs/react'
import SettingsLayout from '~/layouts/SettingsLayout'
import { Trans, useTranslation } from 'react-i18next'

export default function LegalPage() {
  const { t } = useTranslation('legal')
  return (
    <SettingsLayout>
      <Head title={t('pageTitle')} />
      <div className="xl:pl-72 w-full">
        <main className="px-12 py-6 max-w-4xl">
          <h1 className="text-4xl font-semibold mb-8">{t('title')}</h1>

          {/* License Agreement */}
          <section className="mb-10">
            <h2 className="text-2xl font-semibold mb-4">{t('license.title')}</h2>
            {/* The copyright notice and the Apache License text below stay in English: they are legal texts */}
            <p className="text-gray-700 mb-3">Copyright 2024-2026 Crosstalk Solutions, LLC</p>
            <p className="text-gray-700 mb-3">
              Licensed under the Apache License, Version 2.0 (the &quot;License&quot;);
              you may not use this file except in compliance with the License.
              You may obtain a copy of the License at
            </p>
            <p className="text-gray-700 mb-3">
              <a href="https://www.apache.org/licenses/LICENSE-2.0" target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">https://www.apache.org/licenses/LICENSE-2.0</a>
            </p>
            <p className="text-gray-700">
              Unless required by applicable law or agreed to in writing, software
              distributed under the License is distributed on an &quot;AS IS&quot; BASIS,
              WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
              See the License for the specific language governing permissions and
              limitations under the License.
            </p>
          </section>

          {/* Third-Party Software */}
          <section className="mb-10">
            <h2 className="text-2xl font-semibold mb-4">{t('thirdParty.title')}</h2>
            <p className="text-gray-700 mb-4">
              {t('thirdParty.intro')}
            </p>
            <ul className="space-y-3 text-gray-700">
              <li>
                <strong>Kiwix</strong> - {t('thirdParty.projects.kiwix')} (GPL-3.0 License)
                <br />
                <a href="https://kiwix.org" target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">https://kiwix.org</a>
              </li>
              <li>
                <strong>Kolibri</strong> - {t('thirdParty.projects.kolibri')} (MIT License)
                <br />
                <a href="https://learningequality.org/kolibri" target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">https://learningequality.org/kolibri</a>
              </li>
              <li>
                <strong>Ollama</strong> - {t('thirdParty.projects.ollama')} (MIT License)
                <br />
                <a href="https://ollama.com" target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">https://ollama.com</a>
              </li>
              <li>
                <strong>CyberChef</strong> - {t('thirdParty.projects.cyberchef')} (Apache 2.0 License)
                <br />
                <a href="https://github.com/gchq/CyberChef" target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">https://github.com/gchq/CyberChef</a>
              </li>
              <li>
                <strong>FlatNotes</strong> - {t('thirdParty.projects.flatnotes')} (MIT License)
                <br />
                <a href="https://github.com/dullage/flatnotes" target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">https://github.com/dullage/flatnotes</a>
              </li>
              <li>
                <strong>Qdrant</strong> - {t('thirdParty.projects.qdrant')} (Apache 2.0 License)
                <br />
                <a href="https://github.com/qdrant/qdrant" target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">https://github.com/qdrant/qdrant</a>
              </li>
            </ul>
          </section>

          {/* Privacy Statement */}
          <section className="mb-10">
            <h2 className="text-2xl font-semibold mb-4">{t('privacy.title')}</h2>
            <p className="text-gray-700 mb-3">
              {t('privacy.intro')}
            </p>
            <ul className="list-disc list-inside space-y-2 text-gray-700">
              <li><Trans t={t} i18nKey="privacy.zeroTelemetry" components={{ strong: <strong /> }} /></li>
              <li><Trans t={t} i18nKey="privacy.localFirst" components={{ strong: <strong /> }} /></li>
              <li><Trans t={t} i18nKey="privacy.noAccounts" components={{ strong: <strong /> }} /></li>
              <li><Trans t={t} i18nKey="privacy.networkOptional" components={{ strong: <strong /> }} /></li>
            </ul>
          </section>

          {/* Content Disclaimer */}
          <section className="mb-10">
            <h2 className="text-2xl font-semibold mb-4">{t('content.title')}</h2>
            <p className="text-gray-700 mb-3">
              {t('content.p1')}
            </p>
            <p className="text-gray-700 mb-3">
              {t('content.p2')}
            </p>
            <p className="text-gray-700">
              {t('content.p3')}
            </p>
          </section>

          {/* Medical Disclaimer */}
          <section className="mb-10">
            <h2 className="text-2xl font-semibold mb-4">{t('medical.title')}</h2>
            <p className="text-gray-700 mb-3">
              {t('medical.p1')}
            </p>
            <p className="text-gray-700 mb-3 font-semibold">
              {t('medical.notSubstitute')}
            </p>
            <ul className="list-disc list-inside space-y-2 text-gray-700 mb-3">
              <li>{t('medical.seekAdvice')}</li>
              <li>{t('medical.neverDisregard')}</li>
              <li>{t('medical.emergency')}</li>
              <li>{t('medical.outdated')}</li>
            </ul>
          </section>

          {/* Data Storage Notice */}
          <section className="mb-10">
            <h2 className="text-2xl font-semibold mb-4">{t('storage.title')}</h2>
            <p className="text-gray-700 mb-3">
              {t('storage.intro')}
            </p>
            <ul className="list-disc list-inside space-y-2 text-gray-700">
              <li><strong>{t('storage.installDir')}</strong> /opt/project-nomad</li>
              <li><strong>{t('storage.downloadedContent')}</strong> /opt/project-nomad/storage</li>
              <li><strong>{t('storage.appData')}</strong> {t('storage.appDataValue')}</li>
            </ul>
            <p className="text-gray-700 mt-3">
              {t('storage.control')}
            </p>
          </section>

        </main>
      </div>
    </SettingsLayout>
  )
}
